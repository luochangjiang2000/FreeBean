import { bleText } from './protocol.js'

const FRAME_SIZE = 160
const SAMPLES_PER_FRAME = 960
const SAMPLE_RATE = 48000

function concat(parts) {
  const size = parts.reduce((total, part) => total + part.length, 0)
  const output = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

function crc32Ogg(bytes) {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte << 24
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x80000000 ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0
    }
  }
  return crc >>> 0
}

function page(packets, serial, sequence, granule, flags = 0) {
  const segments = []
  const bodyParts = []
  for (const packet of packets) {
    bodyParts.push(packet)
    let remaining = packet.length
    while (remaining >= 255) {
      segments.push(255)
      remaining -= 255
    }
    segments.push(remaining)
  }
  const header = new Uint8Array(27 + segments.length)
  header.set(new TextEncoder().encode('OggS'), 0)
  header[4] = 0
  header[5] = flags
  const view = new DataView(header.buffer)
  view.setBigUint64(6, BigInt(granule), true)
  view.setUint32(14, serial, true)
  view.setUint32(18, sequence, true)
  header[26] = segments.length
  header.set(segments, 27)
  const output = concat([header, ...bodyParts])
  new DataView(output.buffer).setUint32(22, crc32Ogg(output), true)
  return output
}

function headerPages() {
  const head = new Uint8Array(19)
  head.set(new TextEncoder().encode('OpusHead'), 0)
  head.set([1, 1], 8)
  const headView = new DataView(head.buffer)
  headView.setUint16(10, 0, true)
  headView.setUint32(12, SAMPLE_RATE, true)
  headView.setInt16(16, 0, true)
  head[18] = 0

  const vendor = new TextEncoder().encode('D3200 Browser')
  const tags = new Uint8Array(16 + vendor.length)
  tags.set(new TextEncoder().encode('OpusTags'), 0)
  const tagsView = new DataView(tags.buffer)
  tagsView.setUint32(8, vendor.length, true)
  tags.set(vendor, 12)
  tagsView.setUint32(12 + vendor.length, 0, true)

  return [page([head], OGG_SERIAL, 0, 0, 0x02), page([tags], OGG_SERIAL, 1, 0)]
}

// Keep the original serial, vendor and one-second page layout. A re-export
// of the same recording must remain byte-identical for backup verification.
const OGG_SERIAL = 0x41524b52
export class OggOpusWriter {
  #pages = headerPages()
  #batch = []
  #frames = 0

  get frames() { return this.#frames }

  #flush(final) {
    this.#pages.push(page(this.#batch, OGG_SERIAL, this.#pages.length,
      this.#frames * SAMPLES_PER_FRAME, final ? 0x04 : 0))
    this.#batch = []
  }

  append(frame) {
    if (frame.length !== FRAME_SIZE) throw new Error(bleText('录音帧长度错误', 'Invalid recording frame length.'))
    // Wait for the next frame before flushing, in case this is the last page.
    if (this.#batch.length === 50) this.#flush(false)
    let end = frame.length
    while (end && frame[end - 1] === 0) end--
    this.#batch.push(frame.subarray(0, end || 1))
    this.#frames++
  }

  finish() {
    if (!this.#batch.length) throw new Error(bleText('录音数据为空', 'No audio received.'))
    this.#flush(true)
    const result = new Blob(this.#pages, { type: 'audio/ogg; codecs=opus' })
    this.#pages = []
    return result
  }
}

export function muxOggOpus(raw) {
  const writer = new OggOpusWriter()
  for (let i = 0; i < raw.length; i += FRAME_SIZE) writer.append(raw.subarray(i, i + FRAME_SIZE))
  return writer.finish()
}
