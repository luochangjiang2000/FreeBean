import { DeviceCrypto } from './crypto.js'
import { DISCOVERY_MODE, createBluetoothRequestOptions } from './bluetoothDiscovery.js'
import { OggOpusWriter } from './oggOpus.js'
import {
  bleText,
  NOTIFY_UUID,
  PacketBuffer,
  SERVICE_UUID,
  WRITE_UUID,
  encryptHandshake,
  getDeviceInfo,
  listFilesWithEnd,
  parseBatteryStatus,
  parseChargingStatus,
  parseDeviceInfo,
  checkedPage,
  deleteFile,
  startFileExport,
  stopFileExport,
} from './protocol.js'

const initialState = {
  supported: !!globalThis.navigator?.bluetooth && !!globalThis.window?.isSecureContext,
  connected: false,
  connecting: false,
  device: null,
  deviceName: null,
  files: [],
  logs: [],
  error: null,
  export: null,
  stopping: false,
  recordStatus: 0,
}

function friendlyBluetoothError(error, discoveryMode) {
  if (error?.name === 'NotFoundError' || /cancel/i.test(error?.message || '')) {
    return discoveryMode === DISCOVERY_MODE.precise
      ? bleText('未选择或未发现兼容录音豆，请将设备靠近电脑后重试', 'No recorder selected. Move the recorder closer and try again.')
      : bleText('未选择设备；Mac 上录音豆可能显示为“未知或不支持的设备”', 'No device selected. Look for the D3200 in the device list.')
  }
  if (error?.name === 'SecurityError') return bleText('请在系统设置中允许自在豆使用蓝牙', 'Allow Bluetooth for FreeBean in System Settings.')
  if (error?.name === 'NetworkError') return bleText('无法建立蓝牙连接；请关闭飞书 App 或其他正在连接录音豆的程序后重试', 'Cannot connect. Disconnect Feishu or other clients and try again.')
  return (typeof error === 'string' ? error : error?.message) || bleText('蓝牙连接失败', 'Bluetooth connection failed.')
}

function cancelled() {
  return new DOMException(bleText('本次传输已取消', 'Transfer cancelled.'), 'AbortError')
}

export class D3200BrowserClient {
  #state = structuredClone(initialState)
  #listeners = new Set()
  #device = null
  #server = null
  #writeCharacteristic = null
  #notifyCharacteristic = null
  #packets = new PacketBuffer()
  #crypto = new DeviceCrypto()
  #waiters = new Set()
  #notificationQueue = Promise.resolve()
  #exportContext = null
  #generation = 0
  #busy = false
  #quietTimer = null
  #cancelledStream = false
  #handshake = null
  #activeFile = false
  #unconfirmed = false

  async #exclusive(operation) {
    if (this.#state.stopping) {
      throw new Error(bleText('正在等待录音豆停止发送，请稍后再试', 'Waiting for the recorder to stop sending. Try again shortly.'))
    }
    if (this.#busy) throw new Error(bleText('正在操作录音豆，请稍后再试', 'The recorder is busy. Try again in a moment.'))
    this.#busy = true
    try {
      return await operation()
    } finally {
      this.#busy = false
    }
  }

  snapshot() {
    return structuredClone(this.#state)
  }

  subscribe(listener) {
    this.#listeners.add(listener)
    listener(this.snapshot())
    return () => this.#listeners.delete(listener)
  }

  #update(changes) {
    Object.assign(this.#state, changes)
    for (const listener of this.#listeners) listener(this.snapshot())
  }

  #log(message, level = 'info') {
    this.#state.logs.push({ time: new Date().toISOString(), message, level })
    this.#state.logs = this.#state.logs.slice(-100)
    this.#update({ logs: this.#state.logs })
  }

  connect(options) {
    return this.#exclusive(() => this.#connect(options))
  }

  async #connect({ discoveryMode = DISCOVERY_MODE.precise } = {}) {
    if (!window.isSecureContext) throw new Error(bleText('本地安全环境不可用，请重新启动自在豆', 'Secure context unavailable. Restart FreeBean.'))
    if (!navigator.bluetooth) throw new Error(bleText('蓝牙组件未加载，请重新启动自在豆', 'Bluetooth unavailable. Restart FreeBean.'))
    if (this.#server?.connected) return this.#refresh()
    const generation = ++this.#generation
    const checkActive = () => {
      if (generation !== this.#generation) throw new Error(bleText('已取消连接', 'Connection cancelled.'))
    }
    this.#packets = new PacketBuffer()
    this.#notificationQueue = Promise.resolve()
    this.#unconfirmed = false
    this.#update({ connecting: true, error: null })
    try {
      const device = await navigator.bluetooth.requestDevice(createBluetoothRequestOptions(discoveryMode))
      if (generation !== this.#generation && device.gatt.connected) device.gatt.disconnect()
      checkActive()
      this.#device = device

      this.#device.addEventListener('gattserverdisconnected', this.#onDisconnected)
      const server = await this.#device.gatt.connect()
      if (generation !== this.#generation && server.connected) server.disconnect()
      checkActive()
      this.#server = server
      const service = await server.getPrimaryService(SERVICE_UUID)
      checkActive()
      const tx = await service.getCharacteristic(WRITE_UUID)
      const rx = await service.getCharacteristic(NOTIFY_UUID)
      checkActive()
      await rx.startNotifications()
      checkActive()
      this.#writeCharacteristic = tx
      this.#notifyCharacteristic = rx
      this.#notifyCharacteristic.addEventListener('characteristicvaluechanged', this.#onNotification)
      this.#update({ connected: true, connecting: false, deviceName: this.#device.name || 'soundcore Work', error: null })
      this.#log(bleText('已连接录音豆', 'Recorder connected.'))
      await this.#refresh()
      return this.snapshot()
    } catch (error) {
      const message = friendlyBluetoothError(error, discoveryMode)
      this.disconnect()
      this.#update({ connected: false, connecting: false, error: message })
      this.#log(bleText(`连接失败：${message}`, `Connection failed. ${message}`), 'error')
      throw new Error(message)
    }
  }

  disconnect() {
    this.#clearConnection()
  }

  #onDisconnected = () => {
    this.#clearConnection()
    this.#log(bleText('录音豆连接已断开', 'Recorder disconnected.'), 'error')
  }

  #clearConnection(reason = new Error(bleText('蓝牙连接断开', 'Bluetooth disconnected.'))) {
    this.#generation++
    clearTimeout(this.#quietTimer)
    this.#cancelledStream = false
    this.#handshake = null
    this.#device?.removeEventListener('gattserverdisconnected', this.#onDisconnected)
    this.#notifyCharacteristic?.removeEventListener?.('characteristicvaluechanged', this.#onNotification)
    for (const w of this.#waiters) {
      clearTimeout(w.timer)
      w.reject(reason)
    }
    this.#waiters.clear()
    if (this.#server?.connected) this.#server.disconnect()
    this.#server = null
    this.#writeCharacteristic = null
    this.#notifyCharacteristic = null
    this.#device = null
    this.#crypto = new DeviceCrypto()
    this.#update({ connected: false, connecting: false, stopping: false, recordStatus: 0, files: [], device: null, export: null })
  }

  // A stop acknowledgement does not guarantee an empty BLE receive queue.
  // Wait for quiet; never drop the connection just to interrupt a download.
  #drain() {
    clearTimeout(this.#quietTimer)
    this.#quietTimer = setTimeout(() => this.#update({ stopping: false }), 1000)
    if (!this.#state.stopping) this.#update({ stopping: true })
  }

  #onNotification = (event) => {
    const server = this.#server
    const value = event.target.value
    const fragment = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    for (const packet of this.#packets.feed(fragment)) {
      const transfer = (packet.cmdType === 0x1a || packet.cmdType === 0x1b) &&
        [0x07, 0x08, 0x12, 0x0a].includes(packet.cmdId)
      const handshake = packet.cmdType === 0x2e && packet.cmdId === 0x01
      const ctx = this.#exportContext
      const opening = this.#handshake
      if (transfer && (!ctx || ctx.signal?.aborted)) {
        if (this.#cancelledStream) this.#drain()
        continue
      }
      if (handshake && !opening) continue
      const current = () => server && server === this.#server &&
        (!transfer || (ctx === this.#exportContext && !ctx.signal?.aborted)) &&
        (!handshake || opening === this.#handshake)
      this.#notificationQueue = this.#notificationQueue
        .then(() => current() && this.#handlePacket(packet))
        .catch((error) => {
          if (!current()) return
          this.#clearConnection(error)
          this.#update({ error: error.message })
          this.#log(error.message, 'error')
        })
    }
  }

  async #handlePacket(packet) {
    const server = this.#server
    const context = this.#exportContext
    const opening = this.#handshake
    if (packet.cmdType === 0x01 && packet.cmdId === 0x01) {
      if ((packet.status & 15) !== 1 || packet.payload.length < 3) throw new Error(bleText('设备信息读取失败', 'Cannot read device information.'))
      const device = parseDeviceInfo(packet.payload)
      this.#update({ device, recordStatus: device.recordStatus ?? this.#state.recordStatus, error: null })
    } else if (packet.cmdType === 0x01 && packet.cmdId === 0x03) {
      const battery = parseBatteryStatus(packet.payload)
      this.#update({ device: { ...(this.#state.device || {}), ...battery }, error: null })
    } else if (packet.cmdType === 0x01 && packet.cmdId === 0x04) {
      const charging = parseChargingStatus(packet.payload)
      this.#update({ device: { ...(this.#state.device || {}), ...charging }, error: null })
    } else if (packet.cmdType === 0x18 && packet.cmdId === 0x82 && packet.payload.length) {
      const recordStatus = packet.payload[0]
      if (recordStatus >= 0 && recordStatus <= 2) {
        this.#update({ recordStatus })
        this.#log(recordStatus === 1 ? bleText('录音豆正在录音', 'Recording in progress.') : recordStatus === 2 ? bleText('录音已暂停', 'Recording paused.') : bleText('录音已停止', 'Recording stopped.'))
      }
    } else if (packet.cmdType === 0x1a || packet.cmdType === 0x1b) {
      if (packet.cmdId === 0x06 && packet.payload.length >= 4) {
        this.#update({recordStatus: 1})
      } else if (packet.cmdId === 0x07 && this.#exportContext) {
        if (this.#exportContext.hasHead) throw new Error(bleText('录音文件头重复', 'Duplicate recording header.'))
        const secret = await this.#crypto.prepareFile(packet.payload)
        if (server !== this.#server || context !== this.#exportContext || context.signal?.aborted) return
        if (secret?.fileId === this.#exportContext.fileId) {
          this.#exportContext.expected = secret.fileSize
          this.#exportContext.hasHead = true
        } else throw new Error(bleText('设备返回的录音编号不符，已停止', 'Unexpected recording ID. Transfer stopped.'))
      } else if ((packet.cmdId === 0x08 || packet.cmdId === 0x12) && this.#exportContext) {
        await this.#consumeSlices(packet.payload)
        if (context !== this.#exportContext || context.signal?.aborted) return
      }
    } else if (packet.cmdType === 0x2e && packet.cmdId === 0x01) {
      const ok = await this.#crypto.completeHandshake(packet.payload)
      if (server !== this.#server || opening !== this.#handshake) return
      if (!ok) throw new Error(bleText('ECDH 握手校验失败', 'Device handshake failed.'))
      this.#log(bleText('已建立本地解密会话', 'Local session ready.'))
    }

    if (server !== this.#server) return
    if (this.#state.recordStatus && this.#exportContext) {
      throw new Error(bleText('录音状态改变，已停止传输', 'Recorder state changed. Transfer stopped.'))
    }
    for (const waiter of [...this.#waiters]) {
      if (!waiter.predicate(packet)) continue
      clearTimeout(waiter.timer)
      this.#waiters.delete(waiter)
      waiter.resolve(packet)
    }
  }

  async #consumeSlices(payload) {
    const context = this.#exportContext
    if (!context.hasHead) throw new Error(bleText('缺少录音文件头', 'Missing recording header.'))
    if (!payload.length || payload.length % 166 !== 0) {
      throw new Error(bleText('蓝牙分片不完整', 'Truncated Bluetooth packet.'))
    }
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
    for (let offset = 0; offset < payload.length; offset += 166) {
      const sequence = view.getUint32(offset, true)
      context.first ??= sequence
      const index = context.writer.frames
      if (sequence !== context.first + index || index >= context.frames) {
        throw new Error(bleText('蓝牙传输缺帧或多帧，请重新连接', 'Missing or extra audio frames. Reconnect to retry.'))
      }
      if (payload[offset + 4] & 1) context.marks.push(index * 20)
      const frame = await this.#crypto.decryptChunk(context.fileId, sequence, payload.subarray(offset + 5, offset + 165))
      if (!this.#server || this.#exportContext !== context || context.signal?.aborted) return
      context.writer.append(frame)
      context.lastSeen = Date.now()
    }
    const progress = Math.min(99, Math.floor(context.writer.frames * 100 / context.frames))
    if (progress !== this.#state.export?.progress) {
      this.#update({ export: {fileId: context.fileId, status: 'downloading', progress,
        receivedBytes: context.writer.frames * 160, expectedBytes: context.frames * 160} })
    }
  }

  #request(bytes, predicate, timeoutMs, label, signal) {
    if (signal?.aborted) return Promise.reject(cancelled())
    let abort
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject, timer: null }
      waiter.timer = setTimeout(() => {
        this.#waiters.delete(waiter)
        const error = new Error(bleText(`${label}超时，请唤醒录音豆后重试`, `${label} timed out. Wake the recorder and try again.`))
        this.#clearConnection(error)
        reject(error)
      }, timeoutMs)
      this.#waiters.add(waiter)
      if (signal) {
        abort = () => {
          if (!this.#waiters.delete(waiter)) return
          clearTimeout(waiter.timer)
          this.#handshake = null
          this.#drain()
          if (this.#exportContext) {
            this.#cancelledStream = true
            const server = this.#server
            this.#write(stopFileExport()).catch(() => {
              if (server === this.#server)
                this.#log(bleText('停传指令未送达，正在丢弃剩余数据', 'Stop request failed; discarding remaining packets.'), 'error')
            })
          }
          reject(cancelled())
        }
        signal.addEventListener('abort', abort, {once:true})
      }
      this.#write(bytes).catch(error => {
        clearTimeout(waiter.timer)
        this.#waiters.delete(waiter)
        reject(error)
      })
    }).finally(() => { if (abort) signal.removeEventListener('abort', abort) })
  }

  async #write(bytes) {
    if (!this.#writeCharacteristic || !this.#server?.connected) throw new Error(bleText('未连接录音豆', 'Recorder is not connected.'))
    if (this.#writeCharacteristic.writeValueWithoutResponse) {
      await this.#writeCharacteristic.writeValueWithoutResponse(bytes)
    } else {
      await this.#writeCharacteristic.writeValue(bytes)
    }
  }

  refresh(options) {
    return this.#exclusive(() => this.#refresh(options))
  }

  async #refresh({ silent = false } = {}) {
    await this.#request(getDeviceInfo(), (packet) => packet.cmdType === 0x01 && packet.cmdId === 0x01, 8000, bleText('读取设备信息', 'Reading recorder details'))
    await this.#listFiles({ silent })
    return this.snapshot()
  }

  listFiles(options) {
    return this.#exclusive(() => this.#listFiles(options))
  }

  async #listFiles({ silent = false } = {}) {
    const collected = new Map()
    this.#activeFile = false
    for (let page = 0; ; page += 1) {
      if (page >= 500) throw new Error(bleText('设备列表分页超限，无法确认完整性', 'Recorder returned too many pages. Unable to verify the list.'))
      const response = await this.#request(listFilesWithEnd(page), packet => packet.cmdType === 0x1b && packet.cmdId === 0x0e, 8000, bleText(`读取录音列表第 ${page + 1} 页`, `Reading page ${page + 1}`))
      const { files, active } = checkedPage(response)
      this.#activeFile ||= active
      for (const file of files) {
        if (collected.has(file.fileId)) throw new Error(bleText('设备列表出现重复录音，请重新连接', 'Duplicate recording in device list. Please reconnect.'))
        collected.set(file.fileId, file)
      }
      if (files.length < 10) break
    }
    this.#update({ files: [...collected.values()].sort((a, b) => b.fileId - a.fileId) })
    if (!silent) this.#log(bleText(`已读取 ${collected.size} 条录音`, `Recordings found: ${collected.size}`))
    return this.snapshot().files
  }

  async #ensureCrypto(signal) {
    if (this.#crypto.hasSession) return
    const server = this.#server
    const key = await this.#crypto.publicKey()
    if (server !== this.#server) throw new Error(bleText('蓝牙已断开','Bluetooth disconnected.'))
    this.#handshake = {}
    try {
      await this.#request(encryptHandshake(key), packet => packet.cmdType === 0x2e && packet.cmdId === 0x01, 12000, bleText('建立本地解密会话', 'Opening a local session'), signal)
    } finally { this.#handshake = null }
    if (!this.#crypto.hasSession) throw new Error(bleText('无法建立录音解密会话', 'Cannot open a local session.'))
  }

  // 仅在调用方已核对选项并取得逐批确认后使用。没有批量删除命令、重试或本地删除。
  deleteRecording(fileId, expectedMs, finalCheck) {
    return this.#exclusive(async () => {
      const command = deleteFile(fileId)
      const server = this.#server
      const serial = this.#state.device?.serialNumber
      if (this.#unconfirmed) throw new Error(bleText('上次删除未确认，请断开后重新连接核对', 'Last deletion unconfirmed. Reconnect to verify.'))
      if (!server?.connected || !serial || !Number.isSafeInteger(expectedMs) || expectedMs <= 0) {
        throw new Error(bleText('设备身份或录音时长不可确认，未删除', 'Cannot verify device or duration. Nothing deleted.'))
      }
      const check = () => {
        const s = this.#state
        if (s.stopping) throw new Error(bleText('上一条传输尚未停止，未删除', 'Transfer still active. Nothing deleted.'))
        if (this.#server !== server || !server.connected || s.device?.serialNumber !== serial ||
            s.files.find(f => f.fileId === fileId)?.sizeBytes !== expectedMs) {
          throw new Error(bleText('设备或所选文件发生变化，未删除', 'Device or selection changed. Nothing deleted.'))
        }
        if (s.recordStatus !== 0 || s.device.recordStatus !== 0 || this.#activeFile) {
          throw new Error(bleText('请确认设备已停止录音，再刷新列表', 'Stop recording before refreshing.'))
        }
      }
      check()
      const before = await this.#refresh({silent: true})
      check()
      // The folder can disappear while the device is returning pages.
      if (typeof finalCheck !== 'function' || await finalCheck() !== true)
        throw new Error(bleText('最终核验未通过，未删除','Final check failed. Nothing deleted.'))
      check()
      this.#unconfirmed = true
      try {
        const reply = await this.#request(command, p => p.cmdType === 0x1a && p.cmdId === 0x10, 10000, bleText('删除回执', 'Waiting for deletion confirmation'))
        // 同款 04.92 的成功码为低四位 1。仅凭回包不能认定已删除。
        if ((reply.status & 15) !== 1) throw new Error(bleText('设备未返回成功回执', 'Recorder did not confirm deletion.'))
        await new Promise(resolve => setTimeout(resolve, 350))
        const after = await this.#refresh({silent: true})
        const kept = new Map(after.files.map(f => [f.fileId, f.sizeBytes]))
        if (server !== this.#server || !server.connected || after.device?.serialNumber !== serial ||
            kept.has(fileId) || kept.size !== before.files.length - 1 ||
            before.files.some(f => f.fileId !== fileId && kept.get(f.fileId) !== f.sizeBytes)) {
          throw new Error(bleText('设备回读与预期不符', 'Device list did not match the expected result.'))
        }
        this.#unconfirmed = false
        return after
      } catch (error) {
        throw new Error(bleText(`删除结果待核实（${error.message}），请断开重连查看列表，不要重复删除`, `Deletion unconfirmed (${error.message}). Reconnect and check the list. Do not repeat the deletion.`))
      }
    })
  }

  exportRecording(fileId, {signal} = {}) {
    return this.#exclusive(async () => {
      if (signal?.aborted) throw cancelled()
      try {
        return await this.#exportRecording(fileId, signal)
      } catch (error) {
        if (error.name === 'AbortError') {
          // An in-flight prepareFile/handshake may still settle on the old object.
          this.#crypto = new DeviceCrypto()
          this.#update({export:{fileId,status:'cancelled'}})
        }
        throw error
      }
    })
  }

  async #exportRecording(fileId, signal) {
    if (this.#activeFile || this.#state.recordStatus) throw new Error(bleText('请先结束录音，再刷新列表', 'Stop recording and refresh the list.'))
    const file = this.#state.files.find((item) => item.fileId === fileId)
    if (!file) throw new Error(bleText('当前录音列表里没有这个文件，请先刷新', 'Recording not found. Refresh the list.'))
    if (file.sizeBytes % 20 !== 0) throw new Error(bleText('录音时长异常', 'Invalid recording duration.'))
    await this.#ensureCrypto(signal)
    if (signal?.aborted) throw cancelled()
    if (this.#state.stopping) throw new Error(bleText('录音豆还在发送上次的数据，请稍后再试', 'Previous recording is still arriving. Try again shortly.'))
    if (this.#state.recordStatus) throw new Error(bleText('请先停止录音', 'Stop recording first.'))
    const context = this.#exportContext = {
      signal, fileId, frames: file.sizeBytes / 20, writer: new OggOpusWriter(),
      marks: [], hasHead: false, lastSeen: Date.now()
    }
    const watchdog = setInterval(() => {
      if (Date.now() - this.#exportContext.lastSeen > 45000)
        this.#clearConnection(new Error(bleText('蓝牙传输停滞，未保存', 'Bluetooth transfer stalled. Nothing saved.')))
    }, 5000)
    this.#update({ export: { fileId, status: 'downloading', progress: 0, receivedBytes: 0, expectedBytes: context.frames * 160 } })
    try {
      this.#cancelledStream = false
      const end = await this.#request(startFileExport(fileId), packet => (packet.cmdType === 0x1a || packet.cmdType === 0x1b) && packet.cmdId === 0x0a, 7200000, bleText('导出录音', 'Exporting recording'), signal)
      if (signal?.aborted) throw cancelled()
      if (end.payload.length < 9 || end.payload[0] !== 0 ||
          new DataView(end.payload.buffer, end.payload.byteOffset).getUint32(5, true) !== fileId) {
        throw new Error(bleText('设备结束通知与录音不符，未保存', 'Completion message does not match the recording. Nothing saved.'))
      }
      if (!context.hasHead || !context.writer.frames) throw new Error(bleText('设备没有返回完整的可解密录音', 'Incomplete transfer. Nothing saved.'))
      const frames = context.writer.frames
      if (context.frames !== frames || ![frames * 160, frames * 166, 0xffffffff].includes(context.expected)) {
        throw new Error(bleText('传输长度与设备文件头不符，未保存。请重连后重试', 'Transfer length mismatch. Nothing saved. Reconnect to retry.'))
      }
      const durationMs = frames * 20
      const ogg = context.writer.finish()
      const result = { fileId, durationMs, ogg, marks: context.marks }
      this.#update({
        export: { fileId, status: 'complete', progress: 100, receivedBytes: frames * 160, expectedBytes: frames * 160 },
        files: this.#state.files.map((item) => item.fileId === fileId ? { ...item, exported: true, estimatedDurationMs: durationMs } : item),
      })
      this.#log(bleText('设备录音读取完成', 'Recording received.'))
      return result
    } catch (error) {
      if (error.name !== 'AbortError' && this.#server) this.#clearConnection(error)
      throw error
    } finally {
      clearInterval(watchdog)
      this.#crypto.clearFile(fileId)
      this.#exportContext = null
    }
  }
}
