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
let requests=0,reads=0,saves=0
const files=[1,2,3].map(n=>({fileId:1700000000+n,sizeBytes:200}))
const records=[{id:files[0].fileId,stage:'imported',marks:[],ms:200}]
const dir={folder:'/demo',records}
let current={folder:'',records:[]}
window.freebean.call=async(op,args)=>{
  if(op==='list')return current
  if(op==='choose'){
    requests++
    expect(args.count===2,'prompt count')
    if(requests===1)return {cancelled:true}
    return current=dir
  }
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
let connected=false
Object.assign(modules.d3200BrowserClient.D3200BrowserClient.prototype,{
  async connect(){connected=true},
  snapshot(){return {files,connected,device:{firmwareVersion:'mock'}}},
  disconnect(){connected=false},
  async exportRecording(fileId){
    reads++
    return {fileId,durationMs:200,marks:[],ogg:new Blob([new Uint8Array([8])])}
  }
})
await click('start')
expect(!visible('state')&&!visible('move')&&!visible('remove')&&!visible('choose')&&!visible('copyNew'),'premature status or action')
expect(el('files').rows.length===3 && requests===0,'browse')
const boxes=[...el('files').querySelectorAll('input')]
boxes[1].click()
boxes[2].click()
await click('copy')
expect(requests===1&&reads===0&&saves===0,'cancelled export')
expect(el('files').querySelectorAll('input:checked').length===2,'selection lost on cancel')
await click('copy')
expect(requests===2&&reads===1&&saves===1,'duplicate not skipped')
expect(visible('choose')&&visible('state')&&document.querySelectorAll('.tag.imported').length===2,'stored state')
await click('copyNew')
expect(requests===2&&saves===2,'unexpected picker on second export')
await click('disconnect')
expect(!visible('start')&&visible('connect')&&el('files').rows.length===3,'returning user')
return true
