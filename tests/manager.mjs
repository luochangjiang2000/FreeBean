import assert from 'node:assert/strict'
import { inventory, cleanup } from '../ui/manager.js'
const a={fileId:12345,sizeBytes:240}, b={fileId:45678,sizeBytes:120}
const first={id:a.fileId,ms:240,marks:[120],stage:'imported',sha:'a'.repeat(64)}
const second={id:b.fileId,ms:120,marks:[],stage:'imported',sha:'b'.repeat(64)}
const rows=inventory([a,b],[first,second])
const [saved,fresh]=inventory([a,b],[first])
const [conflict]=inventory([a],[{...first,ms:80}])
assert.equal(conflict.stage,'error')
assert.equal(fresh.stage,'new')
const removed=[]
let prompts=0, clears=0
const copy=r=>r.id===first.id ? first:second
const test={
  client:{async deleteRecording(id,ms,check){assert.equal(await check(),true);removed.push([id,ms])}},
  guard(){},progress(){},verify:copy,read:copy,
  confirm(ids){prompts++;assert.deepEqual(ids,[a.fileId,b.fileId]);return true},
  cancel(){clears++}
}
for(const list of [[fresh],[first],[conflict],[saved,saved],[saved,fresh],[]])
  await assert.rejects(cleanup(list,test))
for (const change of [{sha:'e'.repeat(64)}, {marks:[40]}, {ms:80}, {id:999}, {stage:'error'}])
  await assert.rejects(cleanup(rows,{...test,verify:r=>r.id===a.fileId?first:{...second,...change}}))
assert.equal(prompts,0)
assert.equal(clears,5)
assert.equal(await cleanup(rows,{...test,confirm:()=>false}),0)
let connected=true
await assert.rejects(cleanup(rows,{...test,guard(){if(!connected)throw Error('offline')},
  confirm(){connected=false;return true}}),/offline/)
let changed=false
await assert.rejects(cleanup(rows,{...test,confirm(){changed=true;return true},verify:r=>changed?{...copy(r),sha:''}:copy(r)}))
assert.deepEqual(removed,[])
assert.equal(await cleanup(rows,test),2)
assert.deepEqual(removed,[[a.fileId,240],[b.fileId,120]])
const calls=[]
await assert.rejects(cleanup(rows,{...test,client:{async deleteRecording(id){calls.push(id);throw Error('no ack')}}}))
assert.deepEqual(calls,[a.fileId])
console.log('Copy comparison, explicit confirmation, interrupted batches and conflict protection passed.')

// Only explicit device deletion allows recordings with no known local copy.
const unclassified=inventory([a,b],null)
const directCalls=[]
const direct={
  ...test,allowUnverified:true,
  read(){throw Error('do not download')},verify(){throw Error('do not read a folder')},
  client:{async deleteRecording(id,ms,check){assert.equal(await check(),true);directCalls.push(id)}},
  confirm(ids,unverified){assert.deepEqual(ids,[a.fileId,b.fileId]);assert.deepEqual(ids,unverified);return true}
}
await assert.rejects(cleanup(unclassified,test))
await assert.rejects(cleanup([conflict],direct))
for(const result of [false,null,undefined,1,'true'])
  assert.equal(await cleanup(unclassified,{...direct,confirm:()=>result}),0)
assert.deepEqual(directCalls,[])
assert.equal(await cleanup(unclassified,direct),2)
assert.deepEqual(directCalls,[a.fileId,b.fileId])
const mixed=[saved,fresh]
await assert.rejects(cleanup(mixed,{...direct,read:copy,verify:r=>({...copy(r),marks:[]})}))
assert.equal(await cleanup(mixed,{...direct,read:copy,verify:copy,confirm(ids,unverified){
  assert.deepEqual(ids,[a.fileId,b.fileId])
  assert.deepEqual(unverified,[b.fileId])
  return false
}}),0)
assert.deepEqual(directCalls,[a.fileId,b.fileId])
console.log('Explicit direct removal: no auto-export, strict consent, mixed selections and conflicts passed.')
