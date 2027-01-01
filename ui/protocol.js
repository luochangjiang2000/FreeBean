export function bleText(zh, en) {
  return globalThis.document?.documentElement?.lang === 'en' ? en : zh
}

export const SERVICE_UUID = '020cf5da-0000-1000-8000-00805f9b34fb'
export const WRITE_UUID = '00007777-0000-1000-8000-00805f9b34fb'
export const NOTIFY_UUID = '00008888-0000-1000-8000-00805f9b34fb'

export function encodeCommand(cmdType, cmdId, payload = new Uint8Array()) {
  const bytes = new Uint8Array(10 + payload.length)
  bytes.set([0x08, 0xee, 0x00, 0x00, 0x00, cmdType & 0xff, cmdId & 0xff])
  bytes[7] = bytes.length & 0xff
  bytes[8] = (bytes.length >>> 8) & 0xff
  bytes.set(payload, 9)
  bytes[bytes.length - 1] = checksum(bytes.subarray(0, bytes.length - 1))
  return bytes
}

export function u16le(value) {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff])
}

export function u32le(value) {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, Number(value), true)
  return bytes
}

export function checksum(bytes) {
  let value = 0
  for (const byte of bytes) value = (value + byte) & 0xff
  return value
}

export function listFilesWithEnd(page = 0) {
  return encodeCommand(0x1b, 0x0e, u16le(page))
}

export function getDeviceInfo() {
  return encodeCommand(0x01, 0x01)
}

export function deleteFile(fileId) {
  if (!Number.isInteger(fileId) || fileId < 1 || fileId >= 0xffffffff) {
    throw new Error(bleText('录音编号无效', 'Invalid recording ID.'))
  }
  return encodeCommand(0x1a, 0x10, u32le(fileId))
}

export function encryptHandshake(publicKey) {
  return encodeCommand(0x2e, 0x01, publicKey)
}

// D3200 offline transfer only. The recorder's microphone and the BLE link stay untouched.
export function stopFileExport() {
  return encodeCommand(0x1a, 0xa9)
}

export function startFileExport(fileId, alreadyTransferred = 0) {
  const payload = new Uint8Array(9)
  payload.set(u32le(alreadyTransferred), 0)
  payload.set(u32le(fileId), 4)
  return encodeCommand(0x1a, 0x07, payload)
}

export class PacketBuffer {
  #buffer = new Uint8Array()

  feed(fragment) {
    const incoming = fragment instanceof Uint8Array ? fragment : new Uint8Array(fragment)
    const joined = new Uint8Array(this.#buffer.length + incoming.length)
    joined.set(this.#buffer)
    joined.set(incoming, this.#buffer.length)
    this.#buffer = joined
    const packets = []

    while (this.#buffer.length >= 10) {
      const start = findHeader(this.#buffer)
      if (start < 0) {
        // Retain a possible split header after leading noise.
        this.#buffer = this.#buffer.slice(-3)
        break
      }
      if (start > 0) this.#buffer = this.#buffer.subarray(start)
      if (this.#buffer.length < 10) break
      const total = this.#buffer[7] | (this.#buffer[8] << 8)
      if (total < 10) {
        this.#buffer = this.#buffer.subarray(1)
        continue
      }
      if (this.#buffer.length < total) break
      const raw = this.#buffer.subarray(0, total)
      this.#buffer = this.#buffer.subarray(total)
      if (checksum(raw.subarray(0, raw.length - 1)) !== raw[raw.length - 1]) continue
      packets.push({
        raw,
        status: raw[4],
        cmdType: raw[5],
        cmdId: raw[6],
        payload: raw.subarray(9, -1),
      })
    }
    this.#buffer = this.#buffer.slice()
    return packets
  }
}

function findHeader(bytes) {
  for (let index = 0; index <= bytes.length - 4; index += 1) {
    if (bytes[index] === 0x09 && bytes[index + 1] === 0xff && bytes[index + 2] === 0x00 && bytes[index + 3] === 0x00) return index
  }
  return -1
}

function readAscii(bytes) {
  const end = bytes.indexOf(0)
  return new TextDecoder().decode(end >= 0 ? bytes.slice(0, end) : bytes).trim()
}

function batteryPercent(raw) {
  if (raw == null || raw > 100) return null
  return raw <= 9 ? (raw + 1) * 10 : raw
}

export function parseBatteryStatus(payload) {
  const result = {}
  if (payload.length > 0) result.battery = batteryPercent(payload[0])
  if (payload.length > 1) result.boxBattery = batteryPercent(payload[1])
  return result
}

export function parseChargingStatus(payload) {
  const result = {}
  if (payload.length > 0) result.charging = payload[0] === 1
  if (payload.length > 1) result.boxCharging = payload[1] === 1
  return result
}

export function parseDeviceInfo(payload) {
  const result = {}
  if (payload.length < 3) return result
  result.connectStatus = payload[0]
  result.battery = batteryPercent(payload[1])
  result.charging = payload[2] === 1
  let offset = 3
  if (payload.length >= offset + 5) {
    result.firmwareVersion = readAscii(payload.slice(offset, offset + 5))
    offset += 5
  }
  if (payload.length >= offset + 16) {
    result.serialNumber = readAscii(payload.slice(offset, offset + 16)).toLowerCase()
    offset += 16
  }
  if (payload.length >= offset + 8) {
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
    result.totalMemoryKb = view.getUint32(offset, true)
    result.freeMemoryKb = view.getUint32(offset + 4, true)
    offset += 8
  }
  if (payload.length > offset) result.boxCharging = payload[offset++] === 1
  if (payload.length >= offset + 5) {
    result.boxFirmware = readAscii(payload.slice(offset, offset + 5))
    offset += 5
  }
  if (payload.length > offset) result.boxBattery = batteryPercent(payload[offset++])
  if (payload.length >= offset + 6) {
    result.boxMac = [...payload.slice(offset, offset + 6)].map((value) => value.toString(16).padStart(2, '0')).join(':')
    offset += 6
  }
  if (payload.length >= offset + 6) {
    offset += 5 // device color, auto-off switch/index, mic light, case light
    result.recordStatus = payload[offset]
    result.recording = result.recordStatus === 1
  }
  return result
}

export function estimateRecordingDurationMs(fileId, endTime, sizeBytes) {
  // 04.92 的 1B/0E 末字段是毫秒，保留旧属性名以兼容已有调用。
  return sizeBytes > 0 ? sizeBytes : (endTime > fileId ? (endTime - fileId) * 1000 : null)
}

export function checkedPage(packet) {
  const {status, payload} = packet
  if ((status & 15) !== 1 || payload.length < 2) throw new Error(bleText('未能读取有效的录音列表', 'Cannot read the recording list.'))
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const count = view.getUint16(0, true)
  const end = 2 + count * 12
  // 04.92 每页末尾另有 8 字节，记录当前文件的编号和时长。
  if (count > 10 || ![0, 8].includes(payload.length - end)) throw new Error(bleText('录音列表不完整', 'Incomplete recording list.'))
  const active = payload.length > end && view.getUint32(end, true) !== 0
  const files = parseFileList(payload)
  if (files.length !== count || files.some(f => !f.fileId || f.fileId === 0xffffffff)) {
    throw new Error(bleText('录音编号或时长异常，请结束录音后刷新', 'Check that recording has stopped, then refresh the list.'))
  }
  return { files, active }
}

export function parseFileList(payload, withEndTime = true) {
  if (payload.length < 2) return []
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const count = view.getUint16(0, true)
  const files = []
  let offset = 2
  const entrySize = withEndTime ? 12 : 8
  for (let index = 0; index < count && offset + entrySize <= payload.length; index += 1) {
    const fileId = view.getUint32(offset, true)
    offset += 4
    const endTime = withEndTime ? view.getUint32(offset, true) : null
    if (withEndTime) offset += 4
    const sizeBytes = view.getUint32(offset, true)
    offset += 4
    if (!sizeBytes) continue
    files.push({
      fileId,
      endTime,
      sizeBytes,
      estimatedDurationMs: estimateRecordingDurationMs(fileId, endTime, sizeBytes),
    })
  }
  return files
}
