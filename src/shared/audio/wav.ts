export const WAV_SAMPLE_RATE = 16000

const HEADER_BYTES = 44
const MAX_SAMPLE = 32767
const MIN_SAMPLE = -32768

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
}

export function encodeWavPcm16(samples: Float32Array, sampleRate: number): Uint8Array {
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new RangeError("sampleRate must be a positive integer")
  }
  const dataBytes = samples.length * 2
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes)
  const view = new DataView(bytes.buffer)
  writeAscii(view, 0, "RIFF")
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(view, 8, "WAVE")
  writeAscii(view, 12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, "data")
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i]!
    const value = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0
    const int = value < 0 ? Math.round(value * 32768) : Math.round(value * 32767)
    view.setInt16(HEADER_BYTES + i * 2, Math.max(MIN_SAMPLE, Math.min(MAX_SAMPLE, int)), true)
  }
  return bytes
}

export function wavDurationMs(bytes: Uint8Array): number {
  if (bytes.byteLength < HEADER_BYTES) return 0
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const channels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bitsPerSample = view.getUint16(34, true)
  const dataBytes = view.getUint32(40, true)
  const blockAlign = channels * (bitsPerSample / 8)
  if (!sampleRate || !blockAlign || !dataBytes) return 0
  return (dataBytes / (sampleRate * blockAlign)) * 1000
}

export function downmixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0)
  if (channels.length === 1) return new Float32Array(channels[0]!)
  let length = Infinity
  for (const channel of channels) length = Math.min(length, channel.length)
  if (!Number.isFinite(length) || length === 0) return new Float32Array(0)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    let sum = 0
    for (const channel of channels) sum += channel[i]!
    out[i] = sum / channels.length
  }
  return out
}

export function resample(samples: Float32Array, sourceRate: number, targetRate: number): Float32Array {
  if (!Number.isFinite(sourceRate) || !Number.isFinite(targetRate) || sourceRate <= 0 || targetRate <= 0) {
    throw new RangeError("sample rates must be positive numbers")
  }
  if (sourceRate === targetRate) return new Float32Array(samples)
  if (samples.length === 0) return new Float32Array(0)
  const targetLength = Math.max(1, Math.round((samples.length * targetRate) / sourceRate))
  const out = new Float32Array(targetLength)

  if (sourceRate > targetRate) {
    // Downsampling: average a window of source samples centered on each output sample's
    // position (to limit aliasing) without shifting the signal phase.
    const ratio = sourceRate / targetRate
    const half = (ratio - 1) / 2
    for (let i = 0; i < targetLength; i++) {
      const center = i * ratio
      let first = Math.ceil(center - half - 1e-9)
      let last = Math.floor(center + half + 1e-9)
      if (first < 0) first = 0
      if (last > samples.length - 1) last = samples.length - 1
      if (last < first) {
        out[i] = samples[Math.min(samples.length - 1, Math.max(0, Math.round(center)))] ?? 0
        continue
      }
      let sum = 0
      for (let j = first; j <= last; j++) sum += samples[j]!
      out[i] = sum / (last - first + 1)
    }
    return out
  }

  // Upsampling: linear interpolation.
  const ratio = sourceRate / targetRate
  for (let i = 0; i < targetLength; i++) {
    const position = i * ratio
    const lower = Math.floor(position)
    const upper = Math.min(samples.length - 1, lower + 1)
    const weight = position - lower
    const a = samples[Math.min(samples.length - 1, lower)] ?? 0
    const b = samples[upper] ?? a
    out[i] = a + (b - a) * weight
  }
  return out
}

export function resampleTo16k(samples: Float32Array, sourceRate: number): Float32Array {
  return resample(samples, sourceRate, WAV_SAMPLE_RATE)
}

export function generateSilenceWav(durationMs = 500, sampleRate = WAV_SAMPLE_RATE): Uint8Array {
  if (!Number.isFinite(durationMs) || durationMs < 0) throw new RangeError("durationMs must be non-negative")
  const count = Math.round((sampleRate * durationMs) / 1000)
  return encodeWavPcm16(new Float32Array(count), sampleRate)
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    let part = ""
    for (let i = 0; i < chunk.length; i++) part += String.fromCharCode(chunk[i]!)
    binary += part
  }
  return btoa(binary)
}

export function base64ToUint8(base64: string): Uint8Array {
  if (typeof base64 !== "string") throw new TypeError("base64 input must be a string")
  const compact = base64.replace(/\s+/g, "")
  if (compact.length === 0) return new Uint8Array(0)
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
    throw new Error("Invalid base64 data")
  }
  let binary: string
  try {
    binary = atob(compact)
  } catch {
    throw new Error("Invalid base64 data")
  }
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}
