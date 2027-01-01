import {bleText as t} from './protocol.js'

export function inventory(files, library) {
  const byId = new Map((library??[]).map(item => [item.id, item]))
  return files.map(file => {
    const id = file.fileId
    const local = byId.get(id)
    const stage = library == null ? 'device' : !local ? 'new' : local.ms !== file.sizeBytes ? 'error' : local.stage
    return { id, ms: file.sizeBytes, stage, device:true,
      marks: stage === 'error' ? undefined : local?.marks }
  })
}

export function assertMatch(row, copy, source) {
  if (copy.stage !== 'imported' || row.id !== copy.id || row.ms !== copy.ms ||
      source.id !== row.id || source.ms !== row.ms || !/^[a-f0-9]{64}$/.test(copy.sha) ||
      source.sha !== copy.sha || JSON.stringify(source.marks) !== JSON.stringify(copy.marks))
    throw new Error(t('本机音频或标记与设备不一致。','The local audio or marks differ from the device.'))
}

// Recheck every local copy before the native prompt, and again immediately before each command.
export async function cleanup(rows, {client,verify,read,guard,confirm,cancel,progress,allowUnverified=false}) {
  const unverified=rows.filter(r=>r.stage!=='imported').map(r=>r.id)
  if (!rows.length || rows.some(r=>!r.device || !Number.isInteger(r.id) || r.id<=0 ||
      !Number.isInteger(r.ms)||r.ms<=0||
      !(r.stage==='imported'||(allowUnverified===true&&['new','device'].includes(r.stage)))) ||
      new Set(rows.map(r=>r.id)).size !== rows.length)
    throw new Error(t('无法确认所选设备录音，请刷新列表。','Cannot verify the selection. Refresh the recorder list.'))
  let count=0
  const proofs=[]
  try {
    for (const [i,r] of rows.entries()) {
      guard()
      if(r.stage!=='imported') { proofs.push(null); continue }
      progress('verify',i)
      const source=await read(r)
      guard()
      assertMatch(r,await verify(r),source)
      proofs.push(source)
    }
    guard()
    if (await confirm(rows.map(r=>r.id),unverified)!==true) return 0
    for (const [i,r] of rows.entries()) {
      guard()
      progress('delete',i)
      await client.deleteRecording(r.id,r.ms,async()=>{
        guard()
        if(r.stage==='imported') assertMatch(r,await verify(r),proofs[i])
        guard()
        return true
      })
      progress('done',++count)
    }
    return count
  } finally { await cancel() }
}
