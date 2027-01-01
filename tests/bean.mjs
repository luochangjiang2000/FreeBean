// 模拟 GATT 回包，只测分片、标记、结束包和完整性；不模拟设备密钥。
import {createHash} from 'node:crypto'
import {muxOggOpus, OggOpusWriter} from '../ui/oggOpus.js'
import assert from 'node:assert/strict'
import {DeviceCrypto} from '../ui/crypto.js'
import {u32le, checksum} from '../ui/protocol.js'
import {D3200BrowserClient} from '../ui/d3200BrowserClient.js'
const id = 1735689600
const idBytes = u32le(id)
let notify, fault='', hasSession=true
Object.defineProperties(DeviceCrypto.prototype,{
  hasSession:{get:()=>hasSession},
  publicKey:{value:async()=>new Uint8Array(65)},
  prepareFile:{value:()=>({fileId:id,fileSize:3*166})},
  decryptChunk:{value:(_,seq,chunk)=>chunk}
})
function send(type,cmd,payload,status=1) {
  const bytes = Uint8Array.from([9,255,0,0,status,type,cmd,(payload.length+10) & 255,(payload.length+10)>>8,...payload,0])
  bytes[bytes.length-1]=checksum(bytes.subarray(0,-1))
  for(const part of [bytes.slice(0,8),bytes.slice(8)]) notify({target:{value:new DataView(part.buffer)}})
}
const channel = {
  startNotifications(){},
  addEventListener(_,fn){notify=fn},
  writeValueWithoutResponse(b){
    if (b[5]===1) return send(1,1,[1,6,0])
    if (b[6]===14) return send(27,14,[1,0,...idBytes,...u32le(0),...u32le(60),...new Uint8Array(8)])
    assert.equal(b[6],7)
    if (fault==='cancel') return client.disconnect()
    if (fault!=='missingHeader') send(26,7,[])
    if (fault==='doubleHeader') send(26,7,[])
    const parts = [2,1,4].map((flag,i)=>[...u32le(40+i),flag,248,255,254,...new Uint8Array(158)])
    if (fault==='gap') parts.splice(1,1)
    if (fault==='truncated') parts[2].pop()
    if (fault==='short') parts.pop()
    if (fault==='start') send(26,6,idBytes)
    send(26,8,parts.flat())
    send(26,10,[0,...u32le(60),...u32le(fault==='endId'?id+1:id)])
  }
}
globalThis.window={isSecureContext:true}
Object.defineProperty(navigator,'bluetooth',{value:{requestDevice:async()=>({
  addEventListener(){},removeEventListener(){},gatt:{connect:()=>({
    connected:true,disconnect(){this.connected=false},
    getPrimaryService:()=>({getCharacteristic:()=>channel})
  })}
})}})
const client=new D3200BrowserClient()
assert.equal((await client.connect()).files[0].fileId,id)
const result=await client.exportRecording(id)
assert.deepEqual(result.marks,[20])
assert.equal(result.durationMs,60)
const hash = async blob => createHash('sha256').update(new Uint8Array(await blob.arrayBuffer())).digest('hex')
assert.equal(await hash(result.ogg),'b12c334d8385470789571d3c2aaf8058fa9cb0a03cc3ead3a0b0ef596a21c887')
assert.equal(client.snapshot().export.progress,100)
client.disconnect()
for (const [kind,reason] of Object.entries({
  gap:/缺帧/, cancel:/断开/, missingHeader:/缺少/, doubleHeader:/重复/,
  short:/长度/, truncated:/分片/, start:/录音状态/, endId:/通知/
})) {
  fault=kind
  await client.connect()
  await assert.rejects(client.exportRecording(id),reason)
  assert.equal(client.snapshot().connected,false)
}
fault=''
// Stop the transfer, not the Bluetooth session. Dispatch stale packets with
// no A9 ACK, then verify that a subsequent read is byte-for-byte unchanged.
const download = channel.writeValueWithoutResponse
const stopped = new AbortController()
stopped.abort()
await client.connect()
const original = client.snapshot().files
await assert.rejects(client.exportRecording(id,{signal:stopped.signal}),{name:'AbortError'})
let stops=0, freshPulls=0
const ac=new AbortController()
channel.writeValueWithoutResponse=b=>{
  if (b[5]===26 && b[6]===7) {
    freshPulls++
    send(26,7,[])
    send(26,8,[...u32le(40),3,248,255,254,...new Uint8Array(158)])
    return
  }
  if (b[5]===26 && b[6]===0xa9) {
    assert.deepEqual([...b.slice(0,9)],[8,238,0,0,0,26,169,10,0])
    assert.equal(b[9],checksum(b.slice(0,9)))
    stops++
    return
  }
  return download(b)
}
const unsub=client.subscribe(s=>{
  if (s.export?.status==='downloading'&&s.export.progress>0) ac.abort()
})
await assert.rejects(client.exportRecording(id,{signal:ac.signal}),{name:'AbortError'})
unsub()
assert.equal(stops,1)
assert.equal(freshPulls,1)
assert.equal(client.snapshot().connected,true)
assert.equal(client.snapshot().export.status,'cancelled')
assert.equal(client.snapshot().stopping,true)
assert.deepEqual(client.snapshot().files,original)
await assert.rejects(client.exportRecording(id),/等待/)
await assert.rejects(client.deleteRecording(id,60),/等待/)
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
await delay(510)
send(26,8,[42])  // malformed late chunk
send(26,10,[0,...u32le(60),...idBytes])
await delay(600)
assert.equal(client.snapshot().stopping,true)
await delay(480)
assert.equal(client.snapshot().stopping,false)
assert.equal(client.snapshot().connected,true)
channel.writeValueWithoutResponse=download
assert.deepEqual((await client.refresh()).files,original)
const retry=await client.exportRecording(id)
assert.deepEqual(retry.marks,[20])
assert.equal(await hash(retry.ogg),await hash(result.ogg))

// Cancel with the header still in flight and an unwritable stop command.
const beforeEarly=client.snapshot().files
const early=new AbortController()
channel.writeValueWithoutResponse=b=>{
  if (b[5]===26 && b[6]===7) {early.abort();send(26,7,[]);return}
  if (b[5]===26 && b[6]===0xa9) {stops++;throw Error('write refused')}
  return download(b)
}
await assert.rejects(client.exportRecording(id,{signal:early.signal}),{name:'AbortError'})
assert.equal(client.snapshot().connected,true)
assert.equal(stops,2)
assert.deepEqual(client.snapshot().files,beforeEarly)
assert(client.snapshot().logs.some(l=>l.message.includes('未送达')))
client.disconnect()
assert.equal(client.snapshot().stopping,false)
// Cancel during setup: the file request was never issued. No stop or disconnect.
hasSession=false
const setup=new AbortController()
let handshakeWrites=0
channel.writeValueWithoutResponse=b=>{
  if(b[5]===46) { handshakeWrites++; setup.abort(); send(46,1,[1]); return }
  return download(b)
}
await client.connect()
await assert.rejects(client.exportRecording(id,{signal:setup.signal}),{name:'AbortError'})
assert.equal(handshakeWrites,1)
assert.equal(client.snapshot().connected,true)
assert.deepEqual(client.snapshot().files,original)
hasSession=true
client.disconnect()
console.log('Cancel preserves the connection, ignores late packets, guards deletion and permits a fresh read.')
channel.writeValueWithoutResponse=download
globalThis.document={documentElement:{lang:'en'}}
const cancelled=client.connect()
client.disconnect()
await assert.rejects(cancelled,/cancel|selected/i)
assert.equal(client.snapshot().connected,false)
await assert.rejects(client.exportRecording(id),/not found/)
delete globalThis.document
// SHA-256 fixtures from the pre-streaming muxer on a page boundary and one
// frame past it. Keeping exactly the same bytes prevents false conflicts.
for(const [n,expected] of [
  [50,'7c47b032116d89bc8c2ac5b7c60b789d9d1d3adeb0cd805d136f18e5c6efb25d'],
  [51,'67a0a1fa0dbcd55a529b852410a0417c8b83b956563923728fd8d19b9c7d6a37'],
  [1155,'9c289cf5689eb040c84d12bcfacf54e879b59a99b60520fed4a6275304ed5790']
]){
  const raw = new Uint8Array(160*n)
  const writer = new OggOpusWriter()
  for(let i=0;i<n;i++){
    raw.set([248,255,254],160*i)
    writer.append(raw.subarray(i*160,(i+1)*160))
  }
  assert.equal(writer.frames,n)
  assert.equal(await hash(writer.finish()),expected)
  assert.equal(await hash(muxOggOpus(raw)),expected)
}
assert.throws(()=>muxOggOpus(new Uint8Array(161)),/长度/)

console.log('D3200 模拟分包、双击标记、断帧拒收通过')

// 所有写操作只进入这个模拟通道。04.92 的两个成功包分别有高位标记和普通状态码。
const {parseDeviceInfo,checkedPage,deleteFile} = await import('../ui/protocol.js')
function infoPacket(serial, state) {
  return [1,6,0,...Buffer.from('04.92'+serial),...u32le(60000000),...u32le(57000000),
    1,...Buffer.from('1.2.2'),9,...new Uint8Array(11),state,...new Uint8Array(14)]
}
const details=parseDeviceInfo(Uint8Array.from(infoPacket('1234567890123456',2)))
assert.equal('boxMac' in details,false)
assert.equal(details.battery,70)
assert.equal(details.boxBattery,100)
assert.equal(details.boxCharging,true)
assert.equal(details.recordStatus,2)
assert.equal(details.totalMemoryKb,60000000)
assert.equal(details.freeMemoryKb,57000000)
assert.throws(()=>deleteFile(0))
assert.throws(()=>checkedPage({status:1,payload:Uint8Array.of(1,0)}))
assert.throws(()=>checkedPage({status:255,payload:Uint8Array.of(0,0)}))

let serial='1234567890123456',state=0,active=0,mode='',deleted=[],list=[]
channel.writeValueWithoutResponse = b=>{
  if (b[5]===1) return send(1,1,infoPacket(serial,state))
  if (b[6]===14) {
    const start=mode==='repeat'?0:b[9]*10
    const group=list.slice(start,start+10)
    const rows=group.flatMap(([key,ms])=>[...u32le(key),...u32le(0),...u32le(ms)])
    return send(27,14,[group.length,0,...rows,...u32le(active),0,0,0,0])
  }
  assert.deepEqual([b[5],b[6],b.length],[26,16,14])
  const key=new DataView(b.buffer).getUint32(9,true)
  deleted.push(key)
  if (mode==='disconnect') { client.disconnect(); return }
  if (mode==='refuse') return send(26,16,[],255)
  if (mode!=='stale') list=list.filter(([k])=>k!==key)
  if (mode==='drop') list=[]
  send(26,16,[],17)
}
list = Array.from({length:11},(_,i)=>[id+i,60])
let s=await client.connect()
assert.equal(s.files.length,11)
await assert.rejects(client.deleteRecording(id,0))
await assert.rejects(client.deleteRecording(id,80))
await assert.rejects(client.deleteRecording(id-1,60))
serial='1234567890123457'
await assert.rejects(client.deleteRecording(id,60),/发生变化/)
serial='1234567890123456'
await client.refresh()
for (state of [1,2]) {
  await assert.rejects(client.deleteRecording(id,60),/停止录音/)
  const previous=state
  state=0
  await client.refresh()
  state=previous
}
state=0
active=id+100
await assert.rejects(client.deleteRecording(id,60),/停止录音/)
active=0
await client.refresh()
mode='repeat'
await assert.rejects(client.deleteRecording(id,60),/重复/)
mode=''
list[0][1]=100
await assert.rejects(client.deleteRecording(id,60),/发生变化/)
assert.deepEqual(deleted,[])
list[0][1]=60
await client.refresh()
await assert.rejects(client.deleteRecording(id,60),/最终核验/)
await assert.rejects(client.deleteRecording(id,60,()=>false),/最终核验/)
await assert.rejects(client.deleteRecording(id,60,async()=>{throw Error('folder removed')}),/folder removed/)
assert.deepEqual(deleted,[])
const pending=client.deleteRecording(id+10,60,()=>true)
await assert.rejects(client.deleteRecording(id+9,60),/正在操作/)
await assert.rejects(client.refresh(),/正在操作/)
s=await pending
assert.equal(s.files.length,10)
assert.deepEqual(deleted,[id+10])
assert(!s.files.some(f=>f.fileId===id+10))
client.disconnect()

for (mode of ['stale','refuse','drop','disconnect']) {
  list=[[id,60],[id+1,60]]
  await client.connect()
  const count=deleted.length
  await assert.rejects(client.deleteRecording(id,60,()=>true),/待核实/)
  await assert.rejects(client.deleteRecording(id,60))
  assert.equal(deleted.length,count+1)
  client.disconnect()
}
mode=''
list=[[id,60]]
await client.connect()
assert.deepEqual((await client.deleteRecording(id,60,()=>true)).files,[])
client.disconnect()
console.log('D3200 模拟删除、状态校验、分页、回读、并发与异常停止通过')
