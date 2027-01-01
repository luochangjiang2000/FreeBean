import {D3200BrowserClient} from './d3200BrowserClient.js'
import {inventory, assertMatch, cleanup} from './manager.js'
import {bleText as t} from './protocol.js'

const $=id=>document.getElementById(id)
const call=(op,args)=>window.freebean.call(op,args)
const icons={
  disc:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  check:'M4 5h16M9 5V3h6v2M6 5l1 16h10l1-16M9 12l2 2 4-4',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  folder:'M3 6V4h6l2 3h10v12H3zM3 10h18',
  refresh:'M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-15-3m-1 5a8 8 0 0 0 15 3',
  help:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9a3 3 0 1 1 4 3q-1 .4-1 2m0 3v.1',
  pause:'M8 5v14M16 5v14',play:'M7 4v16l12-8z',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
}
const icon=name=>'<svg viewBox="0 0 24 24" aria-hidden="true" fill="'+(name==='play'?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="'+icons[name]+'"/></svg>'
for (const i of document.querySelectorAll('i[data-icon]')) i.innerHTML=icon(i.dataset.icon)

const nav=[...document.querySelectorAll('[data-tab]')]
const audio=$('audio')
const table=document.querySelector('.table')
const tools=document.querySelector('.tools')
const recorder=document.querySelector('.recorder')
const hardware=document.querySelector('.hardware')
let unavailable=false
let library=[],folder='',client=null,tab='local',rows=[],busy=false,soundURL=null,transfer='',done=0
let playlist=[], position=0
let activeRead=null, preview=null, savedCount=0, stopping=false
function tempFor(row) {
  return preview?.fileId===row.id && preview.durationMs===row.ms && row.device
}
function needsTransfer(row) {
  return row.stage!=='imported' && !tempFor(row)
}
function listenLabel(row) {
  if(row.stage==='imported') return t('本机播放','Play local')
  if(tempFor(row)) return t('再次播放','Replay')
  return t('传输后试听','Load & play')
}
const selected=new Set()
let anchor=null
const rowBoxes=()=>[...$('files').querySelectorAll('input[type=checkbox]')]
function paintSelection() {
  for(const [i,box] of rowBoxes().entries()) {
    box.checked=selected.has(rows[i].id)
    box.closest('tr').setAttribute('aria-selected',String(box.checked))
  }
  controls()
}
function selectRows(value) {
  if(busy||$('modal').open) return
  selected.clear()
  anchor=null
  if(value) for(const r of rows) selected.add(r.id)
  paintSelection()
}
function toggleRow(index,range) {
  if(busy||$('modal').open) return
  const row=rows[index]
  if(!row) return
  const start=range?rows.findIndex(r=>r.id===anchor):-1
  const check=!selected.has(row.id)
  if(start>=0&&index!==start) {
    for(const item of rows.slice(Math.min(start,index),Math.max(start,index)+1))
      selected.add(item.id)
  } else if(check) selected.add(row.id)
  else selected.delete(row.id)
  anchor=row.id
  paintSelection()
}
function currentRow() {
  const current=playlist[position]
  for(const [index,tr] of [...$('files').rows].entries()) {
    const row=rows[index]
    const button=tr.querySelector('.source')
    if(!row||!button) continue
    const active=current?.id===row.id&&current.ms===row.ms&&!$('player').hidden
    if(!active&&!tr.classList.contains('current')) continue
    tr.classList.toggle('current',active)
    const playing=active&&!audio.paused
    const label=active?(playing?t('暂停','Pause'):audio.ended?t('重播','Replay'):t('继续播放','Resume')):listenLabel(row)
    button.title=label+' '+date(row.id)
    button.setAttribute('aria-label',button.title)
    button.innerHTML='<i>'+icon(playing?'pause':!active&&needsTransfer(row)?'download':'play')+'</i>'
    button.append(label)
  }
}
for(const event of ['play','pause','ended']) audio.addEventListener(event,currentRow)
async function playOrPause(row) {
  const current=playlist[position]
  if(!$('player').hidden&&row.id===current?.id&&row.ms===current.ms&&!audio.error){
    if(audio.paused) await audio.play()
    else audio.pause()
    return
  }
  await play(row)
}
const online=()=>!!client?.snapshot().connected
const picked=()=>rows.filter(r=>selected.has(r.id))
const dateFormat=new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'medium'})
const date=id=>dateFormat.format(new Date(id*1000))
const total=n=>t(n+' 条',n+(n===1?' recording':' recordings'))
function duration(ms,precise=false) {
  const n=Math.floor(ms/1000)
  const stamp=[Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':')
  return (n>=3600?stamp:stamp.slice(3)) + (precise||ms<60000?'.'+String(Math.floor(ms%1000/10)).padStart(2,'0'):'')
}
function note(text,warn=false) {
  $('status').textContent=text
  $('status').classList.toggle('warn',warn)
}
let words
function translate(english) {
  document.documentElement.lang=english?'en':'zh-CN'
  words={
    device:t('设备录音','Recorder'),new:t('未导出','Not exported'),clean:t('待清理','Backed up'),
    local:t('本机录音','Local recordings'),imported:t('已导出','Exported'),error:t('需检查','Check file')
  }
  for (const b of nav) b.querySelector('b').textContent=words[b.dataset.tab]
  const keys={
    connect:t('连接录音豆','Connect recorder'),disconnect:t('断开连接','Disconnect'),
    playLabel:t('播放','Playback'),clearSearch:t('清除搜索','Clear search'),
    locate:t('在访达中显示','Show in Finder'),clear:t('取消选择','Deselect'),
    help:t('使用说明','Guide'),lang:t('English','中文'),refresh:t('刷新','Refresh'),
    copyNew:t('导出全部新录音','Export all new'),copy:t('导出所选','Export selected'),
    listen:t('试听所选','Listen'),previous:t('上一条','Previous'),next:t('下一条','Next'),
    move:t('移动到本机','Move to Mac'),remove:t('从豆中删除','Delete from device'),
    date:t('录音时间 · 本地时区','Recorded · local time'),duration:t('时长','Length'),
    marksLabel:t('标记','Marks'),state:t('状态','Status'),abort:t('取消传输','Cancel transfer'),
    motto:t('让你的录音，回到你手里。','Your recordings, back in your hands.'),
    pitch:t('通过蓝牙连接安克录音豆，浏览、试听和导出录音。','Connect your soundcore Work over Bluetooth to browse, listen and export.'),
    start:t('连接录音豆','Connect recorder'),tips:t('如何连接？','How do I connect?')
  }
  for(const [id,label] of Object.entries(keys)) ($(id).querySelector('b')||$(id)).textContent=label
  $('search').placeholder=t('搜索日期、时间或编号','Date, time or ID')
  $('search').setAttribute('aria-label',$('search').placeholder)
  $('search').title=t('搜索','Search')+' (⌘F)'
  $('refresh').title=t('刷新','Refresh')+' (⌘R)'
  $('clear').title=t('取消选择','Deselect')+' (Esc)'
  $('order').setAttribute('aria-label',t('排序','Sort'))
  $('all').setAttribute('aria-label',t('选择当前列表','Select visible rows'))
  $('closePlayer').setAttribute('aria-label',t('关闭播放器','Close player'))
  const opts=[t('最新在前','Newest first'),t('最早在前','Oldest first'),t('最长在前','Longest first'),t('最短在前','Shortest first')]
  ;[...$('order').options].forEach((o,i)=>o.textContent=opts[i])
  call('language',{lang:english?'en':'zh'}).catch(e=>note(String(e),true))
  note(t('本机处理，无需账号，不上传录音。','On your Mac. No account or uploads.'))
}
function setTab(key) {
  tab=key
  anchor=null
  selected.clear()
  $('search').value=''
  table.scrollTop=0
}
function controls() {
  const active=online(), chosen=picked(), clean=tab==='clean'
  const local=tab==='local', invalid=chosen.some(r=>r.stage==='error')
  const fresh=chosen.filter(r=>['device','new'].includes(r.stage))
  $('bar').hidden=!chosen.length||(!local&&!active)
  $('selectionHint').hidden=!(chosen.length&&invalid)
  $('selectionHint').textContent=t('选中项包含异常文件，请先取消勾选或在文件夹里检查。','Deselect damaged items or check them in the export folder.')
  $('selected').textContent=t('已选 '+chosen.length+' 条',chosen.length+' selected')+' · '+duration(chosen.reduce((n,r)=>n+r.ms,0))
  $('clear').disabled=busy
  $('copyNew').hidden=!!chosen.length||!folder||local||clean||!!$('search').value.trim()||!Number($('copyNew').dataset.count)
  $('copy').hidden=clean||local||!fresh.length
  $('copy').disabled=busy||stopping||invalid
  $('copy').textContent=fresh.length<chosen.length?t('导出新录音 ('+fresh.length+')','Export new ('+fresh.length+')'):t('导出所选','Export selected')
  $('locate').hidden=!local
  $('locate').disabled=busy||invalid
  $('move').disabled=busy||stopping||invalid
  $('move').hidden=local||clean||!folder||!fresh.length||fresh.length!==chosen.length
  $('listen').textContent=chosen.length>1?t('逐条试听','Play selection'):chosen.length?listenLabel(chosen[0]):t('试听所选','Listen')
  if(chosen.length===1&&!$('player').hidden&&playlist[position]?.id===chosen[0].id)
    $('listen').textContent=t('从头播放','Restart')
  $('listen').disabled=busy||!chosen.length||(stopping&&needsTransfer(chosen[0]))||invalid
  $('remove').hidden=local
  $('previous').hidden=$('next').hidden=playlist.length<2
  for(const [id,i,zh,en] of [['previous',position-1,'上一条','Previous'],['next',position+1,'下一条','Next']]){
    const remote=playlist[i]&&needsTransfer(playlist[i])
    $(id).textContent=t(zh,en)+(remote?t(' · 需传输',' · transfer'):'')
  }
  $('previous').disabled=busy||position===0||(stopping&&needsTransfer(playlist[position-1]))
  $('next').disabled=busy||position>=playlist.length-1||(stopping&&needsTransfer(playlist[position+1]))
  $('remove').textContent=clean?t('清理设备副本','Remove copies'):t('从豆中删除','Delete from device')
  $('remove').disabled=busy||stopping||!chosen.length||chosen.some(r=>r.stage==='error'||(clean&&r.stage!=='imported'))
  $('all').checked=chosen.length>0&&chosen.length===rows.length
  $('all').indeterminate=chosen.length>0&&chosen.length<rows.length
  $('allLabel').textContent=$('all').checked?t('取消全选','Deselect all'):$('search').value.trim()?t('全选结果','Select results'):t('全选','Select all')
  $('all').disabled=busy||!rows.length
  $('clearSearch').disabled=busy
  $('refresh').setAttribute('aria-label',$('refresh').title)
  $('files').closest('table').setAttribute('aria-busy',String(busy))
  for(const tr of $('files').rows) tr.classList.toggle('locked',busy)
  for(const id of ['refresh','connect','disconnect','search','order','help','choose','start','lang','tips']) $(id).disabled=busy
  $('refresh').disabled=busy||stopping
  $('reveal').disabled=busy||!folder
  for(const el of document.querySelectorAll('#files button,#files input')) el.disabled=busy||(stopping&&el.classList.contains('remote'))
  for(const el of nav) el.disabled=busy||(!active&&el.dataset.tab!=='local')
}
function showDevice({connected,device:d}) {
  $('connect').hidden=!!connected
  $('disconnect').hidden=$('metrics').hidden=!connected
  $('led').classList.toggle('on',!!connected)
  $('device').classList.toggle('online',!!connected)
  $('device').textContent=connected?t('已连接','Connected')+' · '+(d?.firmwareVersion||'D3200'):'D3200 · '+t('未连接','Offline')
  if(!connected||!d) return
  const pct=n=>Number.isFinite(n)?n+'%':'—'
  const battery=document.createElement('span'),box=document.createElement('span')
  battery.textContent=t('录音豆 ','Mic ')+pct(d.battery)
  box.textContent=t('充电舱 ','Case ')+pct(d.boxBattery)
  $('battery').replaceChildren(battery,box)
  const {totalMemoryKb:size,freeMemoryKb:free}=d
  $('space').hidden=!(size>0&&free>=0&&free<=size)
  if(!$('space').hidden) $('space').value=100*(size-free)/size
  const capacity=n=>n>=1048576?(n/1048576).toFixed(1)+' GB':(n/1024).toFixed(0)+' MB'
  $('capacity').textContent=$('space').hidden?t('容量未知','Storage unknown'):t('可用 ','Free ')+capacity(free)+' / '+capacity(size)
}
function render() {
  const state=client?.snapshot()||{}
  showDevice(state)
  const devices=state.connected?inventory(state.files,folder?library:null):[]
  const groups={device:devices,new:devices.filter(r=>r.stage==='new'),clean:devices.filter(r=>r.stage==='imported'),local:library}
  if(!state.connected&&tab!=='local') { setTab('local'); if(!folder) closePlayer() }
  if(state.connected&&!folder&&tab!=='device') setTab('device')
  $('settling').hidden=!stopping
  $('settling').textContent=t('已请求停传，正在等待录音豆停止发送。可以继续浏览和播放本机录音。','Stop requested. Waiting for the recorder to finish sending. Browsing and local playback remain available.')
  for(const b of nav) {
    const key=b.dataset.tab
    b.hidden=!folder&&key!=='device'
    b.setAttribute('aria-current',tab===key?'page':'false')
    b.querySelector('span').textContent=key==='local'||state.connected?groups[key].length:''
  }
  const query=$('search').value.trim().toLowerCase()
  const previous=new Map(rows.map(r=>[r.id,r]))
  rows=groups[tab].filter(r=>[r.id,date(r.id),r.name].join(' ').toLowerCase().includes(query))
  rows.sort(({newest:(a,b)=>b.id-a.id,oldest:(a,b)=>a.id-b.id,longest:(a,b)=>b.ms-a.ms,shortest:(a,b)=>a.ms-b.ms})[$('order').value])
  // A hidden or changed recording must never be included in a batch.
  const retained=new Set(rows.filter(r=>previous.get(r.id)?.ms===r.ms && previous.get(r.id)?.stage===r.stage).map(r=>r.id))
  for(const id of selected) if(!retained.has(id)) selected.delete(id)
  if(!retained.has(anchor)) anchor=null
  const local=tab==='local'
  const welcome=!state.connected&&!folder&&!unavailable
  document.body.classList.toggle('first',welcome)
  if(welcome) $('hero').append(recorder)
  else hardware.prepend(recorder)
  $('state').hidden=!folder
  $('heading').textContent=welcome?t('欢迎使用自在豆','Welcome to FreeBean'):words[tab]
  $('summary').textContent=welcome?t('安克录音豆 · 本地文件管理','Local file manager for soundcore Work'):total(rows.length)+'　'+duration(rows.reduce((s,r)=>s+r.ms,0))
  $('welcome').hidden=!welcome
  table.hidden=tools.hidden=welcome
  $('refresh').hidden=welcome
  document.querySelector('.destination').hidden=!folder&&!unavailable
  const shortPath=folder.length>46?'…/'+folder.split('/').slice(-2).join('/'):folder
  $('reveal').querySelector('b').textContent=shortPath||t('原文件夹不可用','Folder unavailable')
  $('reveal').title=t('在访达中打开 ','Open in Finder ')+folder
  $('choose').textContent=folder?t('更改位置','Change folder'):t('选择文件夹','Choose folder')
  $('copyNew').dataset.count=groups.new.length
  $('copyNew').textContent=t('导出全部新录音','Export all new')+' ('+groups.new.length+')'
  $('copyNew').disabled=busy||stopping||!groups.new.length||!folder
  $('copyNew').onclick=()=>run(async()=>{
    if(selected.size||$('search').value.trim()) return
    const ms=groups.new.reduce((n,r)=>n+r.ms,0)
    if(groups.new.length>1||ms>=60000) {
      const proceed=await promptUser(t('导出全部新录音？','Export all new recordings?'),
        total(groups.new.length)+' · '+duration(ms)+'\n'+folder+'\n\n'+t('蓝牙传输可能需要较长时间，设备原件保留。','Bluetooth transfers may take a while. Originals stay on the recorder.'),[],t('开始导出','Export'))
      if(!proceed) return
    }
    await copy(groups.new)
  })
  $('empty').hidden=!!rows.length
  $('clearSearch').hidden=!!rows.length||!query
  $('empty').textContent=groups[tab].length?t('没有匹配的录音。','No matching recordings.'):({
    local:unavailable?t('点击上方的「选择文件夹」重新定位录音。','Choose a folder above to find your recordings.'):t('这个文件夹里还没有自在豆录音。请连接录音豆，再导出一条。','No FreeBean exports here yet. Connect your recorder to get started.'),
    device:t('没有已完成的录音。','No finished recordings.'),new:t('没有待导出的录音。','No new recordings.'),
    clean:t('未找到匹配的本机副本。','No matching local copies.')
  })[tab]
  $('listenHint').hidden=local||!rows.some(r=>r.stage!=='error'&&needsTransfer(r))
  $('listenHint').textContent=t('「传输后试听」会先用蓝牙把整条录音传到 Mac 临时内存，不会保存到文件夹。长录音等待较久。','Load & play transfers the entire recording over Bluetooth to temporary memory. It does not save a file. Long recordings may take time.')
  $('all').hidden=false
  const scroll=table.scrollTop
  $('files').replaceChildren()
  for(const [index,row] of rows.entries()) {
    const tr=$('files').insertRow()
    tr.dataset.id=row.id
    const box=document.createElement('input')
    box.type='checkbox'
    box.setAttribute('aria-label',t('选择 ','Select ')+date(row.id))
    box.onclick=e=>toggleRow(index,e.shiftKey)
    tr.insertCell().append(box)
    tr.onclick=e=>{
      if(busy||e.target.closest('button,input,a,label,select,audio')) return
      toggleRow(index,e.shiftKey)
    }
    box.onkeydown=e=>{
      if(!['ArrowDown','ArrowUp'].includes(e.key)) return
      e.preventDefault()
      const next=index+(e.key==='ArrowDown'?1:-1)
      const dest=rowBoxes()[next]
      if(!dest) return
      if(e.shiftKey) {anchor??=row.id;toggleRow(next,true)}
      dest.focus()
    }
    const info=tr.insertCell()
    const title=document.createElement('strong')
    const [day,time]=date(row.id).split(' ')
    title.textContent=time||day
    const detail=document.createElement('div')
    detail.className='sub'
    detail.textContent=day
    info.title=(row.name||'D3200 · '+row.id)
    info.append(title,detail)
    tr.insertCell().textContent=row.ms?duration(row.ms):'—'
    const count=row.marks??(tempFor(row)?preview.marks:null)
    const mark=tr.insertCell()
    mark.textContent=count?.length??'—'
    if(!count)mark.title=t('传输后可查看标记','Marks become available after transfer')
    if(folder) {
      const tag=document.createElement('span')
      tag.className='tag '+row.stage
      tag.textContent=words[row.stage]
      if(row.stage==='error') tag.title=t('请核实本机音频和标记文件','Check local audio and sidecars')
      tr.insertCell().append(tag)
    }
    const listen=tr.insertCell()
    if(row.stage!=='error') {
      const button=document.createElement('button')
      const label=listenLabel(row)
      button.title=label+' '+date(row.id)
      button.className=needsTransfer(row)?'source remote':'source'
      button.setAttribute('aria-label',button.title)
      button.innerHTML='<i>'+icon(needsTransfer(row)?'download':'play')+'</i>'
      button.append(label)
      button.onclick=()=>run(()=>playOrPause(row))
      listen.append(button)
    }
  }
  currentRow()
  paintSelection()
  table.scrollTop=scroll
}
async function load(op='list',args) {
  try {
    const result=await call(op,args)
    if(result.cancelled) return false
    unavailable=!!result.unavailable
    folder=result.folder
    library=result.records
    if(unavailable) note(t('原保存位置不可用，仍可连接和试听。导出时请重新选择。','Previous folder unavailable. Browse now and choose a folder on export.'),true)
    return true
  } catch(e) {
    folder=''
    library=[]
    throw e
  }
}
function reset() {
  const old=client
  if(playlist.some(r=>r.device)) closePlayer()
  client=null
  stopping=false
  preview=null
  old?.disconnect()
  setTab('local')
}
async function run(fn) {
  if(busy) return
  busy=true
  done=0
  savedCount=0
  controls()
  $('copyNew').disabled=true
  try { await fn() }
  catch(e) {
    if(e?.name==='AbortError' && online()) {
      // Never reset the device, list or selection on task cancellation.
      const kept=savedCount?t('已导出的 '+savedCount+' 条仍在本机。',savedCount+' export(s) kept. '):''
      note(kept+t('本次任务已取消，蓝牙仍连接。','Task cancelled. Still connected.'))
    } else {
      const message=e?.message||String(e)
      note((done?t('已回读确认删除 '+done+' 条。',done+' removed and confirmed. '):'')+message,true)
      if(!online() && client) reset()
      try { await load() } catch {}
    }
  } finally {
    busy=false
    $('abort').hidden=$('progress').hidden=true
    render()
  }
}
function guard() {
  if(stopping) throw new Error(t('请等设备停止发送后再试。','Wait for the previous transfer to stop.'))
  if(!online()) throw new Error(t('连接已断开，请重新连接。','Disconnected. Reconnect to continue.'))
  if(client.snapshot().recordStatus) throw new Error(t('请在设备上结束录音。','Stop the recording first.'))
}
async function connect() {
  reset()
  note(t('请允许蓝牙访问，唤醒录音豆并选择设备。','Allow Bluetooth access, wake the recorder and select it.'))
  const current=client=new D3200BrowserClient()
  current.subscribe(s=>{
    if(client!==current) return
    if(stopping!==!!s.stopping) {
      stopping=!!s.stopping
      if(!busy) render()
    }
    if(!s.connected&&!s.connecting&&s.deviceName) {
      preview=null
      if(playlist.some(r=>r.device)) closePlayer()
      if($('modal').open) $('modal').close('cancel')
      if(!busy) {note(t('已断开，请重新连接。','Disconnected. Reconnect to browse the recorder.'));render()}
    }
    if(s.connected && activeRead && !activeRead.signal.aborted && s.export?.status==='downloading') {
      note(transfer+'　'+s.export.progress+'%')
      $('progress').value=s.export.progress
    } else if(s.connected) showDevice(s)
  })
  await current.connect()
  await load()
  guard()
  setTab('device')
  if(!unavailable) note(t('点击整行选择，再点取消。按住 Shift 可连续选择。','Click a row to toggle selection. Shift-click to select a range.'))
}
async function read(row,label,{fresh=false}={}) {
  guard()
  if(!fresh&&tempFor(row)) return preview
  const controller=new AbortController()
  const signal=controller.signal
  activeRead=controller
  $('abort').disabled=false
  transfer=label+'　'+date(row.id)
  note(transfer)
  $('progress').value=0
  $('abort').hidden=$('progress').hidden=false
  try {
    const data=await client.exportRecording(row.id,{signal})
    signal.throwIfAborted()
    guard()
    if(data.durationMs!==row.ms||data.fileId!==row.id) throw new Error(t('录音时长或编号不符。','Duration or recording ID mismatch.'))
    const digest=await crypto.subtle.digest('SHA-256',await data.ogg.arrayBuffer())
    guard()
    signal.throwIfAborted()
    const proof={id:row.id,ms:data.durationMs,marks:data.marks,
      sha:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')}
    return {...data,proof}
  } finally { activeRead=null; $('abort').hidden=$('progress').hidden=true }
}
function encode(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
async function copy(list) {
  if(!list.length) return
  guard()
  if(!folder) {
    let chosen
    try { chosen=await load('choose',{count:list.length}) }
    catch(e) {note(e.message||String(e),true);return}
    if(!chosen) return note(t('已取消导出，保留原来的勾选。','Export cancelled. Your selection is unchanged.'))
    guard()
    // The chosen folder may already contain some or all of this selection.
    const current=new Map(inventory(client.snapshot().files,library).map(r=>[r.id,r]))
    list=list.map(r=>current.get(r.id)?.ms===r.ms?current.get(r.id):null)
    if(list.some(r=>!r||r.stage==='error')) {
      note(t('所选录音与本机副本有冲突，未导出。请检查或更改保存位置。','Conflicting local copies. Check the folder or change it. Nothing exported.'),true)
      return
    }
  }
  const fresh=list.filter(r=>r.stage==='new')
  for(const [i,r] of fresh.entries()) {
    const {ogg,marks,proof}=await read(r,t('正在导出 ','Exporting ')+(i+1)+' / '+fresh.length)
    note(t('正在本机解码，检查录音完整性…','Verifying the recording locally…'))
    const saved=await call('save',{id:r.id,ms:r.ms,marks,base64:await encode(ogg)})
    guard()
    assertMatch(r,saved,proof)
    savedCount++
    library=[...library,saved]
  }
  await load()
  selected.clear()
  const skipped=list.length-fresh.length
  note(t('已导出 '+fresh.length+' 条'+(skipped?'，跳过已有的 '+skipped+' 条':'')+'，设备原件保留。',
    fresh.length+' exported. '+(skipped?skipped+' already saved. ':'')+'Originals kept.'))
}
function promptUser(title,reason,list=[],actionLabel=null) {
  const modal=$('modal')
  $('prompt').textContent=title
  $('reason').textContent=reason
  const risk=list.some(r=>r.stage!=='imported')
  $('risk').hidden=!risk
  $('ack').checked=false
  $('warning').textContent=t('我知道未核验的录音可能只有这一份，仍要继续。','I understand that unverified recordings may have no other copy.')
  $('confirm').classList.toggle('danger',risk)
  $('confirm').disabled=risk
  $('ack').onchange=()=>{ $('confirm').disabled=risk&&!$('ack').checked }
  $('checklist').replaceChildren()
  for(const row of list) {
    const item=document.createElement('div')
    item.textContent=date(row.id)+'　'+duration(row.ms,true)
    if(row.stage!=='imported'){
      item.className='warn'
      item.textContent+=t('　未核验副本','　Unverified')
    }
    $('checklist').append(item)
  }
  $('confirm').hidden=!list.length&&!actionLabel
  $('confirm').textContent=actionLabel||(risk?t('继续确认','Continue'):t('核对副本','Verify copies'))
  $('cancel').textContent=(list.length||actionLabel)?t('取消','Cancel'):t('知道了','Close')
  $('cancel').onclick=()=>modal.close('cancel')
  $('confirm').onclick=()=>modal.close('confirmed')
  modal.returnValue=''
  return new Promise(resolve=>{
    modal.onclose=()=>resolve(modal.returnValue==='confirmed'&&(!risk||$('ack').checked))
    modal.showModal()
  })
}
async function remove(list,{direct=false}={}) {
  guard()
  const risk=list.some(r=>r.stage!=='imported')
  if(!list.length||list.some(r=>r.stage==='error')||(risk&&!direct)) return
  audio.pause()
  const yes=risk ? await promptUser(t('从录音豆删除所选录音？','Delete from the recorder?'),
    t('这批录音中有尚未核验本机副本的文件。不会自动导出，永久删除后无法撤销。请核对时间和时长。',
      'Some recordings have no verified local copy. No export will be made. Permanent deletion cannot be undone. Check the dates and lengths.'),list)
    : await promptUser(t('先核对这批副本','Check these copies'),
    t('将比对每条录音的内容、时长和标记。将再次通过蓝牙读取。核验后还会请你确认，才会删除设备原件。','FreeBean checks audio, duration and marks, reading the device again over Bluetooth. You will be asked again before any originals are deleted.'),list)
  if(!yes) return note(t('已取消，原件保留。','Cancelled. Originals kept.'))
  guard()
  await cleanup(list,{
    client,guard,allowUnverified:direct&&risk,
    // A previous preview is not evidence of the current contents of a device slot.
    read:async row=>(await read(row,t('核对设备录音','Checking recording'),{fresh:true})).proof,
    verify:r=>call('verify',{id:r.id}),
    confirm:(ids,unverified)=>call('confirmDelete',{ids,unverified}),
    cancel:()=>call('cancelDelete'),
    progress:(step,n)=>{
      if(step==='done') {
        done=n
        const id=list[n-1].id
        selected.delete(id)
        if(preview?.fileId===id) preview=null
        if(playlist.some(r=>r.device && r.id===id)) closePlayer()
        return
      }
      const msg=step==='verify'?t('正在核验','Checking'):t('正在删除并回读','Removing and checking')
      note(msg+'　'+(n+1)+' / '+list.length)
    }
  })
  if(!done) return note(t('已取消，设备原件保留。','Cancelled. Originals kept.'))
  selected.clear()
  await load()
  note(t('已从设备删除并回读确认 '+done+' 条，本机文件未改动。',done+' removed and confirmed. Local files unchanged.'))
}
async function move(list) {
  await copy(list)
  guard()
  const current=inventory(client.snapshot().files,library)
  const moved=list.map(r=>current.find(c=>c.id===r.id&&c.ms===r.ms))
  if(moved.some(r=>r?.stage!=='imported')) throw new Error(t('本机副本未就绪。','Local copies not ready.'))
  render()
  await remove(moved)
}
function closePlayer(){
  playlist=[]
  position=0
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  if(soundURL) URL.revokeObjectURL(soundURL)
  soundURL=null
  $('player').hidden=true
  currentRow()
}
async function play(row,queue=[row],index=0) {
  if(needsTransfer(row)&&row.ms>=60000) {
    const proceed=await promptUser(t('先传输整条录音，再试听？','Transfer the entire recording first?'),
      date(row.id)+' · '+duration(row.ms)+'\n\n'+
      t('这条录音要通过蓝牙完整传到 Mac 临时内存，传完才能播放，不会自动导出。可以随时取消传输并留在当前列表。',
        'The whole recording must arrive over Bluetooth before playback. It stays in memory, not your export folder. Cancel to stay in this list.'),
      [],t('开始传输','Start transfer'))
    if(!proceed) return
  }
  const local=row.stage==='imported'
  let file,marks
  if(local){
    note(t('正在读取本机录音…','Reading local audio…'))
    const data=atob(await call('audio',{id:row.id}))
    const bytes=new Uint8Array(data.length)
    for(let i=0;i<bytes.length;i++) bytes[i]=data.charCodeAt(i)
    file=new Blob([bytes],{type:'audio/ogg; codecs=opus'})
    marks=row.marks
  }else{
    const result=await read(row,t('蓝牙传输中，传完后试听','Transferring for playback'))
    preview=result
    file=result.ogg
    marks=result.marks
  }
  closePlayer()
  playlist=queue
  position=index
  soundURL=URL.createObjectURL(file)
  audio.src=soundURL
  $('player').hidden=false
  $('now').textContent=(queue.length>1?(index+1)+' / '+queue.length+'　':'')+(local?t('本机试听','Local'):t('临时试听','In memory'))+'　'+date(row.id)
  $('marks').replaceChildren()
  for(const ms of marks) {
    const b=document.createElement('button')
    b.textContent=t('标记 ','Mark ')+duration(ms,true)
    b.onclick=()=>{audio.currentTime=ms/1000;audio.play().catch(()=>note(t('请点击播放键继续。','Press Play to continue.')))}
    $('marks').append(b)
  }
  try {await audio.play();note(local?t('正在使用本机副本。','Playing the local copy.'):t('整条录音已传至临时内存，未导出。现在导出这条无需重传。','In memory only. Export now without transferring again.'))}
  catch(e) {note(t('此系统暂时无法试听，请导出后用支持 Opus 的播放器打开。','Preview unavailable. Export and use an Opus player.'),true)}
}
$('closePlayer').onclick=closePlayer
$('start').onclick=$('connect').onclick=()=>run(connect)
$('abort').onclick=()=>{
  if(!activeRead||activeRead.signal.aborted) return
  $('abort').disabled=true
  note(t('正在取消本次任务…','Cancelling this task…'))
  activeRead.abort()
}
$('disconnect').onclick=()=>{reset();render();note(t('已断开。','Disconnected.'))}
$('refresh').onclick=()=>run(async()=>{
  if(online()) await client.refresh()
  await load()
  if(!unavailable) note(t('列表已刷新。','List refreshed.'))
})
$('copy').onclick=()=>run(()=>copy(picked()))
$('move').onclick=()=>run(()=>move(picked()))
$('remove').onclick=()=>run(()=>remove(picked(),{direct:tab==='device'||tab==='new'}))
$('listen').onclick=()=>run(()=>{
  const queue=picked()
  if(queue.length) return play(queue[0],queue)
})
for(const [button,delta] of [['previous',-1],['next',1]]) {
  $(button).onclick=()=>run(()=>{
    const index=position+delta
    if(playlist[index]) return play(playlist[index],playlist,index)
  })
}
$('all').onchange=()=>selectRows($('all').checked)
$('clear').onclick=()=>selectRows(false)
$('locate').onclick=()=>run(()=>call('locate',{ids:picked().map(r=>r.id)}))
for(const b of nav) b.onclick=()=>{
  if(tab===b.dataset.tab) return
  setTab(b.dataset.tab)
  render()
}
$('order').onchange=()=>{anchor=null;render()}
$('search').oninput=()=>{
  const before=selected.size
  anchor=null
  table.scrollTop=0
  render()
  if(before>selected.size) note(t('已取消隐藏录音的勾选，操作只针对当前结果。','Hidden rows deselected. Only visible results are affected.'))
}
$('clearSearch').onclick=()=>{$('search').value='';$('search').oninput();$('search').focus()}
window.listShortcut=key=>{
  if(busy||$('modal').open||$('welcome').hidden===false) return
  if(key==='f'||(key==='a'&&document.activeElement===$('search'))){
    $('search').focus()
    $('search').select()
  } else if(key==='a') selectRows(true)
  else if(key==='r') $('refresh').click()
}
document.addEventListener('keydown',e=>{
  if(e.isComposing||busy||$('modal').open) return
  if(e.key==='Escape'){
    if(document.activeElement===$('search')&&$('search').value) return
    selectRows(false)
  }
})
$('reveal').onclick=()=>run(()=>call('reveal'))
$('choose').onclick=()=>run(async()=>{
  if(!await load('choose')) return
  closePlayer()
  selected.clear()
  if(folder) note(t('将保存 Ogg 原音、JSON 和 CSV 标记。','Exports include Ogg audio, JSON and CSV marks.'))
})
$('lang').onclick=()=>{closePlayer();translate(document.documentElement.lang!=='en');render()}
$('tips').onclick=()=>promptUser(t('如何连接安克录音豆？','Connect your D3200'),t(
  '1. 确认录音已结束。将录音豆放回有电的充电舱，再取出放在 Mac 旁。\n\n2. 断开飞书、旧网页和其他录音管理器，不用解绑设备。\n\n3. 点「连接录音豆」，允许蓝牙访问，选中自己的设备。','1. Stop recording. Place the recorder in its charged case, then take it out near your Mac.\n\n2. Disconnect other apps or tabs. Do not unbind the recorder.\n\n3. Click Connect recorder, allow Bluetooth access and select your D3200.'))
$('help').onclick=()=>promptUser(t('自在豆 · 使用说明','FreeBean guide'),t(
  '1. 结束录音，断开飞书和其他客户端。唤醒录音豆，点击连接。点整行选中或取消，Shift 连选。⌘A 全选当前结果，Esc 取消，⌘F 搜索，⌘R 刷新。\n\n2. 连接后可直接试听。勾选多条后用「上一条」「下一条」逐条试听。只有导出时才需要选文件夹。标记可以点击跳转。「传输后试听」先把整条录音传至临时内存，保留最近一条供回放和导出，断开时释放。「取消传输」停止当前任务和剩余队列，不主动断开蓝牙。\n\n3. 移动会先导出，再核验并请你确认是否删除原件。「从豆中删除」也可删除未导出的录音，不会替你备份。\n\n4. 本地时间来自设备，换时区可能导致显示变化。自在豆不上传数据，请注意所选文件夹的云同步设置。\n\n非官方应用。感谢 Recording Bean Web、Soundcore 和 BeanPod 开源社区。',
  '1. Stop recording, disconnect Feishu or other clients, then wake and connect your recorder. Click rows to toggle, Shift-click for a range. ⌘A selects results, Esc clears selection, ⌘F searches, ⌘R refreshes.\n\n2. Browse first. Choose a destination when you click Export selected. Load & play transfers the full file into memory. The last preview is reused until disconnect. Cancelling stops the batch without disconnecting. Click marks to seek.\n\n3. Move exports, verifies and asks you to confirm removal. Delete from device can permanently remove recordings without making a copy.\n\n4. Dates use local time. FreeBean never uploads audio. Check cloud sync settings for your folder.\n\nUnofficial app. Thanks to Recording Bean Web, Soundcore and BeanPod.'))
window.addEventListener('pagehide',()=>{closePlayer();reset()})
translate(!(window.initialLocale||navigator.language).toLowerCase().startsWith('zh'))
run(load)
