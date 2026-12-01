import { createHash } from 'node:crypto'
import { crc32, inflateSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import convert from 'heic-convert'
import { LIMITS, formatBytes, type Attachment, type AttachmentData, type AttachmentRef } from '../shared/attachments'

export class AttachmentError extends Error {}

export class AttachmentStore {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  async addConverted(name: string, bytes: Uint8Array): Promise<Attachment> {
    const buf = Buffer.from(bytes)
    if (!isHeic(buf)) return this.add(name, buf)
    return this.add(name.replace(/\.(heic|heif)$/i, '') + '.jpg', await heicToJpeg(name, buf))
  }

  add(name: string, bytes: Uint8Array): Attachment {
    const buf = Buffer.from(bytes)
    const meta = inspect(name, buf)
    const id = createHash('sha256').update(buf).digest('hex')
    const file = join(this.dir, id)
    if (!existsSync(file)) {
      writeFileSync(`${file}.tmp`, buf)
      renameSync(`${file}.tmp`, file)
    }
    return { id, ...meta }
  }

  has(id: string): boolean {
    return /^[0-9a-f]{64}$/.test(id) && existsSync(join(this.dir, id))
  }

  resolve(ref: AttachmentRef): Attachment {
    const bytes = this.bytes(ref.id)
    if (!bytes) throw new AttachmentError(`${ref.name} is no longer in Neurath’s attachment store; remove it and attach the file again`)
    return { id: ref.id, ...inspect(ref.name, bytes) }
  }

  bytes(id: string): Buffer | null {
    if (!/^[0-9a-f]{64}$/.test(id)) return null
    try {
      return readFileSync(join(this.dir, id))
    } catch {
      return null
    }
  }

  read(id: string): AttachmentData | null {
    const bytes = this.bytes(id)
    if (!bytes) return null
    try {
      return { mediaType: inspect('file', bytes).mediaType, data: bytes.toString('base64') }
    } catch {
      return null
    }
  }

  blocks(attachments: Attachment[]): unknown[] {
    checkTotal(attachments)
    return attachments.map((a) => {
      const bytes = this.bytes(a.id)
      if (!bytes) throw new AttachmentError(`${a.name} is no longer in Neurath's attachment store`)
      if (a.kind === 'image') return { type: 'image', source: { type: 'base64', media_type: a.mediaType, data: bytes.toString('base64') } }
      if (a.kind === 'pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') }, title: a.name }
      return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: bytes.toString('utf8') }, title: a.name }
    })
  }
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'heif'])

export function isHeic(b: Buffer): boolean {
  return b.length >= 12 && b.subarray(4, 8).toString('latin1') === 'ftyp' && HEIC_BRANDS.has(b.subarray(8, 12).toString('latin1'))
}

export async function heicToJpeg(name: string, buf: Buffer): Promise<Buffer> {
  let out: Buffer | null = null
  try {
    for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5]) {
      out = Buffer.from(await convert({ buffer: buf, format: 'JPEG', quality }))
      if (out.length <= LIMITS.imageBytes) return out
    }
  } catch (e) {
    throw new AttachmentError(`${name} couldn’t be converted from HEIC to JPEG (${(e as Error).message}). Export it as JPEG or PNG and attach that`)
  }
  return out!
}

const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' }

export function exportCopy(ref: Pick<Attachment, 'id' | 'name'>, bytes: Buffer): { path: string; kind: Attachment['kind'] } {
  const meta = inspect(ref.name, bytes)
  const ext = EXTENSIONS[meta.mediaType] ?? 'txt'
  const stem = ref.name.replace(/[/\\:\0]/g, '_').replace(/\.[^.]*$/, '').slice(0, 120) || 'attachment'
  const dir = join(tmpdir(), 'neurath-attachments', ref.id)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${stem}.${ext}`)
  writeFileSync(path, bytes)
  return { path, kind: meta.kind }
}

export function checkTotal(attachments: Pick<Attachment, 'size'>[]): void {
  if (attachments.length > LIMITS.files) throw new AttachmentError(`A message can carry at most ${LIMITS.files} attachments`)
  const total = attachments.reduce((n, a) => n + a.size, 0)
  if (total > LIMITS.totalBytes) throw new AttachmentError(`Attachments add up to ${formatBytes(total)}; one message can carry at most ${formatBytes(LIMITS.totalBytes)}`)
}

const UNSUPPORTED: Record<string, string> = {
  heic: 'HEIC photos aren’t accepted by Claude. Export it as JPEG or PNG and attach that.',
  heif: 'HEIF photos aren’t accepted by Claude. Export it as JPEG or PNG and attach that.',
  tiff: 'TIFF images aren’t accepted by Claude. Export it as PNG and attach that.',
  tif: 'TIFF images aren’t accepted by Claude. Export it as PNG and attach that.',
  bmp: 'BMP images aren’t accepted by Claude. Export it as PNG and attach that.',
  docx: 'Word documents can’t be read through this integration. Save it as PDF or plain text and attach that.',
  doc: 'Word documents can’t be read through this integration. Save it as PDF or plain text and attach that.',
  xlsx: 'Spreadsheets can’t be read through this integration. Export the sheet as CSV and attach that.',
  xls: 'Spreadsheets can’t be read through this integration. Export the sheet as CSV and attach that.',
  pptx: 'Presentations can’t be read through this integration. Export it as PDF and attach that.',
  key: 'Keynote files can’t be read through this integration. Export it as PDF and attach that.',
  pages: 'Pages documents can’t be read through this integration. Export it as PDF and attach that.',
  zip: 'Archives can’t be read through this integration. Attach the files inside instead.'
}

type Meta = Omit<Attachment, 'id'>

export function inspect(name: string, buf: Buffer): Meta {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  if (buf.length === 0) throw new AttachmentError(`${name} is empty`)
  const image = imageType(buf)
  if (image) {
    if (buf.length > LIMITS.imageBytes) throw new AttachmentError(`${name} is ${formatBytes(buf.length)}; images can be at most ${formatBytes(LIMITS.imageBytes)}`)
    const size = imageSize(image, buf)
    if (!size) throw new AttachmentError(`${name} looks like a ${image.replace('image/', '').toUpperCase()} but can’t be read; it may be damaged`)
    if (size.width > LIMITS.imagePixels || size.height > LIMITS.imagePixels)
      throw new AttachmentError(`${name} is ${size.width}×${size.height} px; images can be at most ${LIMITS.imagePixels} px on a side`)
    const broken = imageDamage(image, buf)
    if (broken) throw new AttachmentError(`${name} is a damaged ${image.replace('image/', '').toUpperCase()} (${broken}), so it can’t be sent. Export or save the image again and attach the new file`)
    return { name, kind: 'image', mediaType: image, size: buf.length, ...size }
  }
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    if (buf.length > LIMITS.pdfBytes) throw new AttachmentError(`${name} is ${formatBytes(buf.length)}; PDFs can be at most ${formatBytes(LIMITS.pdfBytes)}`)
    if (!buf.subarray(-1024).toString('latin1').includes('%%EOF')) throw new AttachmentError(`${name} is an incomplete PDF; it may be damaged or still downloading`)
    return { name, kind: 'pdf', mediaType: 'application/pdf', size: buf.length }
  }
  if (UNSUPPORTED[ext]) throw new AttachmentError(`${name}: ${UNSUPPORTED[ext]}`)
  if (isText(buf)) {
    if (buf.length > LIMITS.textBytes)
      throw new AttachmentError(`${name} is ${formatBytes(buf.length)} of text; text files can be at most ${formatBytes(LIMITS.textBytes)}, and Neurath won’t send part of one`)
    return { name, kind: 'text', mediaType: 'text/plain', size: buf.length }
  }
  throw new AttachmentError(`${name} isn’t an image, PDF or text file, so Claude can’t read it through this integration`)
}

function isText(buf: Buffer): boolean {
  if (buf.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf)
    return true
  } catch {
    return false
  }
}

function imageType(b: Buffer): string | null {
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif'
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

export function imageSize(type: string, b: Buffer): { width: number; height: number } | null {
  try {
    if (type === 'image/png') {
      if (b.subarray(12, 16).toString('latin1') !== 'IHDR') return null
      return positive(b.readUInt32BE(16), b.readUInt32BE(20))
    }
    if (type === 'image/gif') return positive(b.readUInt16LE(6), b.readUInt16LE(8))
    if (type === 'image/webp') {
      const chunk = b.subarray(12, 16).toString('latin1')
      if (chunk === 'VP8X') return positive(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))
      if (chunk === 'VP8L') {
        const bits = b.readUInt32LE(21)
        return positive(1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff))
      }
      if (chunk === 'VP8 ') return positive(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff)
      return null
    }
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const marker = b[i + 1]
      if (marker === 0xff) {
        i++
        continue
      }
      const len = b.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return positive(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5))
      i += 2 + len
    }
    return null
  } catch {
    return null
  }
}

const positive = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null)

function imageDamage(type: string, b: Buffer): string | null {
  try {
    if (type === 'image/png') return pngDamage(b)
    if (type === 'image/jpeg') {
      if (!b.includes(Buffer.from([0xff, 0xda]))) return 'no image data'
      return b.subarray(-64).includes(Buffer.from([0xff, 0xd9])) ? null : 'it is cut off before its end'
    }
    if (type === 'image/gif') {
      if (!b.subarray(13).includes(0x2c)) return 'no image data'
      return b[b.length - 1] === 0x3b ? null : 'it is cut off before its end'
    }
    if (type === 'image/webp') {
      const riff = b.readUInt32LE(4) + 8
      if (riff > b.length) return 'it is cut off before its end'
      for (let i = 12; i < riff; ) {
        if (i + 8 > riff) return 'a chunk is cut off'
        const size = b.readUInt32LE(i + 4)
        i += 8 + size + (size % 2)
        if (i > riff) return 'a chunk is cut off'
      }
      return null
    }
    return null
  } catch {
    return 'its structure can’t be read'
  }
}

const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
const PNG_DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2]
]

function pngDamage(b: Buffer): string | null {
  let i = 8
  let first = true
  let ended = false
  const idat: Buffer[] = []
  let ihdr: Buffer | null = null
  while (i < b.length) {
    if (i + 12 > b.length) return 'it is cut off in the middle of a chunk'
    const len = b.readUInt32BE(i)
    const type = b.subarray(i + 4, i + 8).toString('latin1')
    if (i + 12 + len > b.length) return 'it is cut off in the middle of a chunk'
    const data = b.subarray(i + 8, i + 8 + len)
    if (crc32(b.subarray(i + 4, i + 8 + len)) !== b.readUInt32BE(i + 8 + len)) return `the ${type} chunk is corrupted`
    if (first && type !== 'IHDR') return 'it doesn’t start with a header'
    first = false
    if (type === 'IHDR') ihdr = data
    else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') {
      ended = true
      break
    }
    i += 12 + len
  }
  if (!ihdr || ihdr.length !== 13) return 'it has no valid header'
  if (!idat.length) return 'it has no image data'
  if (!ended) return 'it is cut off before its end'
  const width = ihdr.readUInt32BE(0)
  const height = ihdr.readUInt32BE(4)
  const [depth, colour, compression, filter, interlace] = [ihdr[8], ihdr[9], ihdr[10], ihdr[11], ihdr[12]]
  const channels = PNG_CHANNELS[colour]
  if (!channels || !PNG_DEPTHS[colour].includes(depth)) return 'its colour type or bit depth is invalid'
  if (compression !== 0 || filter !== 0 || interlace > 1) return 'its header names an unknown method'
  const passes =
    interlace === 1
      ? ADAM7.map(([x, y, dx, dy]) => ({ w: Math.max(0, Math.ceil((width - x) / dx)), h: Math.max(0, Math.ceil((height - y) / dy)) })).filter((p) => p.w && p.h)
      : [{ w: width, h: height }]
  const rowBytes = (w: number) => 1 + Math.ceil((w * channels * depth) / 8)
  const expected = passes.reduce((n, p) => n + p.h * rowBytes(p.w), 0)
  let pixels: Buffer
  try {
    pixels = inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1 })
  } catch (e) {
    return (e as Error).name === 'RangeError' || /buffer|output/i.test((e as Error).message) ? 'it holds more image data than its size allows' : 'its image data is corrupted'
  }
  if (pixels.length !== expected) return pixels.length < expected ? 'its image data is incomplete' : 'it holds more image data than its size allows'
  let at = 0
  for (const p of passes) {
    for (let row = 0; row < p.h; row++) {
      if (pixels[at] > 4) return 'a row of its image data has an invalid filter'
      at += rowBytes(p.w)
    }
  }
  return null
}
