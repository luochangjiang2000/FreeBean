// Executed only in the isolated WebKit test, without native or device access.
const el=id=>document.getElementById(id)
const visible=id=>!!el(id).getClientRects().length
const expect=(ok,msg)=>{if(!ok)throw new Error(msg)}
const click=async id=>{
  expect(visible(id)&&!el(id).disabled,'Unavailable: '+id)
  el(id).click()
  for(let i=0;i<100&&el('lang').disabled;i++) await new Promise(resolve=>setTimeout(resolve,10))
  expect(!el('lang').disabled,'Busy: '+id)
}
expect(visible('start')&&!visible('choose')&&!visible('connect'),'first screen')
expect(!document.querySelector('nav').getClientRects().length,'first screen sidebar')
let requests=0,reads=0,saves=0,confirmations=0,deletes=0
const files=[1,2,3].map(n=>({fileId:1700000000+n,sizeBytes:200}))
const records=[{id:files[0].fileId,stage:'imported',marks:[],ms:200}]
const dir={folder:'/demo',records}
let current={folder:'',records:[]}
window.freebean.call=async(op,args)=>{
  if(op==='list')return current
  if(op==='confirmDelete'){
    confirmations++
    if(confirmations===1) expect(args.unverified.join(',')===args.ids.join(',')&&args.ids.length===2,'unverified IDs')
    else expect(!args.unverified.length&&args.ids.length===1,'backup check')
    return false
  }
  if(op==='cancelDelete')return true
  if(op==='choose'){
    requests++
    expect(args.count===2,'prompt count')
    if(requests===1)return {cancelled:true}
    return current=dir
  }
  if(op==='verify')return records.find(r=>r.id===args.id)
  if(op==='save'){
    saves++
    const {id,ms,marks}=args
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array([8]))),v=>v.toString(16).padStart(2,'0')).join('')
    const row={id,ms,marks,sha,stage:'imported'}
    records.push(row)
    return row
  }
  throw new Error('Unexpected operation: '+op)
}
let connected=false,stall=false,notifyState,stopping=false
Object.assign(modules.d3200BrowserClient.D3200BrowserClient.prototype,{
  subscribe(fn){notifyState=fn},
  async connect(){connected=true},
  async refresh(){return this.snapshot()},
  async deleteRecording(){deletes++},
  snapshot(){return {files,connected,stopping,device:{firmwareVersion:'mock'}}},
  disconnect(){connected=false},
  async exportRecording(fileId,{signal}){
    if(stall) return new Promise((_,reject)=>signal.addEventListener('abort',()=>{
      stopping=true
      notifyState(this.snapshot())
      reject(signal.reason)
    },{once:true}))
    reads++
    return {fileId,durationMs:200,marks:[],ogg:new Blob([new Uint8Array([8])])}
  }
})
await click('start')
expect(!visible('state')&&!visible('move')&&!visible('bar')&&!visible('choose')&&!visible('copyNew'),'premature status or action')
expect(el('files').rows.length===3 && requests===0,'browse')
expect(visible('listenHint')&&el('files').querySelector('button.remote'),'transfer cost must be visible before preview')
files[2].sizeBytes=300000
el('search').value='1700'
el('search').dispatchEvent(new Event('input'))
{
  el('files').querySelector('button.remote svg path').dispatchEvent(new MouseEvent('click',{bubbles:true}))
  expect(!el('files').querySelector('input:checked'),'play icon must not change selection')
}
expect(el('modal').open&&!visible('risk')&&visible('confirm')&&!reads,'long clip consent before transfer')
await click('cancel')
files[2].sizeBytes=200
el('search').dispatchEvent(new Event('input'))
const checked=()=>[...el('files').querySelectorAll('input:checked')].map(b=>b.closest('tr').dataset.id)
const row=i=>el('files').rows[i]
const tap=(element,shift=false)=>element.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:shift}))
for (const item of [row(0),row(0).querySelector('strong'),row(0).querySelector('.sub'),row(0).cells[2],row(0).cells[3],row(0).cells[0],row(0).querySelector('input')]){
  tap(item)
  expect(checked().length===1&&visible('bar')&&visible('remove')&&visible('listen'),'row must toggle on once')
  tap(item)
  expect(checked().length===0&&!visible('bar'),'row must toggle off once')
}
tap(row(0))
tap(row(2),true)
expect(checked().length===3,'range selection')
await click('clear')
tap(row(1))
tap(row(2).querySelector('input'))
const ids=checked().sort().join()
el('order').value='oldest'
el('order').dispatchEvent(new Event('change'))
expect(checked().sort().join()===ids,'sort must retain selection by id')
await click('refresh')
expect(checked().sort().join()===ids,'refresh lost selection')
el('search').value=String(files[0].fileId)
el('search').dispatchEvent(new Event('input'))
expect(checked().length===1,'hidden selection is unsafe')
el('search').value='1700'
el('search').dispatchEvent(new Event('input'))
el('order').value='newest'
el('order').dispatchEvent(new Event('change'))
tap(row(1))
expect(checked().sort().join()===ids,'selection lost after filter')
expect(requests===0&&reads===0&&saves===0&&deletes===0,'selecting must have no side effects')
el('audio').play=async()=>{}
stall=true
el('listen').click()
expect(visible('abort'),'cancel must be available')
tap(row(0))
expect(checked().sort().join()===ids,'selection changed while busy')
await click('abort')
expect(connected&&visible('disconnect')&&!visible('welcome')&&visible('settling'),'cancel preserves connection and device view')
expect(el('search').value==='1700'&&el('files').querySelectorAll('input:checked').length===2,'keep query and selection')
expect(saves===0&&deletes===0&&requests===0&&!visible('player'),'no playback, export or deletion after abort')
stopping=false
notifyState({connected,stopping})
stall=false
expect(!visible('settling')&&!el('listen').disabled,'release after quiet')
el('search').value=''
el('search').dispatchEvent(new Event('input'))
expect(checked().sort().join()===ids,'selection lost when search cleared')
await click('listen')
expect(visible('next')&&reads===1,'selected preview')
const before=checked().join()
tap(row(1).querySelector('button svg'))
await new Promise(resolve=>setTimeout(resolve,20))
expect(checked().join()===before&&reads===1,'playback controls must not change selection or retransfer')
expect(row(1).classList.contains('current'),'playing row')
expect(document.documentElement.scrollWidth<=innerWidth&&el('bar').scrollWidth<=el('bar').clientWidth+1,'toolbar overflow')
const oldURL=el('audio').src
stall=true
el('next').click()
await click('abort')
stopping=false
notifyState({connected,stopping})
stall=false
expect(el('audio').src===oldURL&&visible('player')&&row(1).classList.contains('current'),'cancel should keep previous playback')
await click('next')
expect(reads===2&&visible('previous')&&el('next').disabled,'last preview')
await click('previous')
expect(reads===3&&requests===0&&saves===0,'preview does not ask or export')
await click('closePlayer')
el('remove').click()
expect(el('modal').open&&visible('risk')&&el('confirm').disabled,'direct delete needs risk acknowledgment')
await click('cancel')
expect(confirmations===0&&deletes===0,'cancel must not authorize')
el('remove').click()
el('ack').click()
await click('confirm')
expect(confirmations===1&&deletes===0&&requests===0&&reads===3&&saves===0,'cancel native confirmation')
expect(el('files').querySelectorAll('input:checked').length===2,'selection lost on delete cancel')
reads=0
await click('copy')
expect(requests===1&&reads===0&&saves===0,'cancelled export')
expect(el('files').querySelectorAll('input:checked').length===2,'selection lost on cancel')
await click('copy')
expect(requests===2&&reads===0&&saves===1,'reuse preview and skip duplicate')
expect(visible('choose')&&visible('state')&&document.querySelectorAll('.tag.imported').length===2,'stored state')
tap(row(1))
el('remove').click()
await click('confirm')
expect(reads===1&&confirmations===2&&!deletes,'cleanup must re-read even when preview cached')
const kept=records.pop()
await click('refresh')
expect(!checked().length,'stale selection must not silently become unverified')
records.push(kept)
await click('refresh')
tap(row(0))
expect(!visible('copyNew')&&visible('copy'),'selected and bulk export should not compete')
tap(row(0))
expect(visible('copyNew'),'bulk should return')
stall=true
el('copyNew').click()
expect(visible('abort'),'cancel batch')
await click('abort')
expect(connected&&saves===1&&!deletes&&visible('disconnect'),'cancel batch must not disconnect')
stopping=false
notifyState({connected,stopping})
stall=false
await click('copyNew')
expect(requests===2&&saves===2,'unexpected picker on second export')
await click('disconnect')
expect(!visible('start')&&visible('connect')&&el('files').rows.length===3,'returning user')
tap(row(0).querySelector('.tag'))
expect(checked().length===1&&visible('locate')&&!visible('remove')&&!visible('copy'),'local row actions')
window.listShortcut('a')
expect(checked().length===3,'select visible')
document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
expect(!checked().length,'clear shortcut')
el('search').value='no results'
el('search').dispatchEvent(new Event('input'))
expect(visible('clearSearch')&&!visible('bar'),'empty results')
await click('clearSearch')
expect(el('files').rows.length===3,'clear search')
current={folder:'',records:[],unavailable:true}
await click('refresh')
expect(visible('choose')&&!visible('start')&&visible('connect'),'repair missing folder offline')
return true
