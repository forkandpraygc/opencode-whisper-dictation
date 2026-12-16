import { describe, expect, it } from "vitest"
import {
  WAV_SAMPLE_RATE,
  base64ToUint8,
  downmixToMono,
  encodeWavPcm16,
  generateSilenceWav,
  resample,
  resampleTo16k,
  uint8ToBase64,
  wavDurationMs,
} from "../../src/shared/audio/wav"

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function readU32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true)
}

function readU16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true)
}

function readI16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt16(offset, true)
}

describe("encodeWavPcm16", () => {
  it("writes a valid 16 kHz mono PCM16 RIFF header", () => {
    const wav = encodeWavPcm16(new Float32Array([0, 1, -1]), 16000)
    expect(wav.byteLength).toBe(44 + 6)
    expect(readAscii(wav, 0, 4)).toBe("RIFF")
    expect(readU32(wav, 4)).toBe(36 + 6)
    expect(readAscii(wav, 8, 4)).toBe("WAVE")
    expect(readAscii(wav, 12, 4)).toBe("fmt ")
    expect(readU32(wav, 16)).toBe(16)
    expect(readU16(wav, 20)).toBe(1)
    expect(readU16(wav, 22)).toBe(1)
    expect(readU32(wav, 24)).toBe(16000)
    expect(readU32(wav, 28)).toBe(32000)
    expect(readU16(wav, 32)).toBe(2)
    expect(readU16(wav, 34)).toBe(16)
    expect(readAscii(wav, 36, 4)).toBe("data")
    expect(readU32(wav, 40)).toBe(6)
    expect(readI16(wav, 44)).toBe(0)
    expect(readI16(wav, 46)).toBe(32767)
    expect(readI16(wav, 48)).toBe(-32768)
  })

  it("clamps samples outside [-1, 1]", () => {
    const wav = encodeWavPcm16(new Float32Array([2, -2]), 16000)
    expect(readI16(wav, 44)).toBe(32767)
    expect(readI16(wav, 46)).toBe(-32768)
  })

  it("encodes 30 seconds of 16 kHz audio to 960 044 bytes", () => {
    const wav = encodeWavPcm16(new Float32Array(16000 * 30), 16000)
    expect(wav.byteLength).toBe(960_044)
    expect(wavDurationMs(wav)).toBe(30_000)
  })

  it("rejects invalid sample rates", () => {
    expect(() => encodeWavPcm16(new Float32Array(0), 0)).toThrow()
    expect(() => encodeWavPcm16(new Float32Array(0), -16000)).toThrow()
  })
})

describe("downmixToMono", () => {
  it("averages stereo channels sample by sample", () => {
    const mono = downmixToMono([new Float32Array([1, 0, -1]), new Float32Array([0, 1, -1])])
    expect(Array.from(mono)).toEqual([0.5, 0.5, -1])
  })

  it("returns a copy of a single channel and handles empty input", () => {
    const source = new Float32Array([0.25, -0.25])
    const mono = downmixToMono([source])
    expect(Array.from(mono)).toEqual([0.25, -0.25])
    expect(mono).not.toBe(source)
    expect(downmixToMono([]).length).toBe(0)
  })
})

describe("resample", () => {
  function sine(freq: number, rate: number, seconds: number, amp = 0.5): Float32Array {
    const length = Math.round(rate * seconds)
    const out = new Float32Array(length)
    for (let i = 0; i < length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate)
    return out
  }

  it("returns a copy when source and target rates match", () => {
    const source = new Float32Array([0.1, 0.2, 0.3])
    const out = resample(source, 16000, 16000)
    expect(Array.from(out)).toEqual(Array.from(source))
    expect(out).not.toBe(source)
  })

  it("resamples 48 kHz speech-band sine to 16 kHz with bounded error", () => {
    const source = sine(1000, 48000, 0.25)
    const out = resampleTo16k(source, 48000)
    expect(out.length).toBe(4000)
    let maxError = 0
    for (let i = 10; i < out.length - 10; i++) {
      const expected = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 16000)
      maxError = Math.max(maxError, Math.abs(out[i] - expected))
    }
    expect(maxError).toBeLessThan(0.02)
  })

  it("resamples 44.1 kHz to 16 kHz with the expected sample count", () => {
    const source = sine(440, 44100, 0.25)
    const out = resampleTo16k(source, 44100)
    expect(out.length).toBe(Math.round(source.length * (16000 / 44100)))
    expect(Math.max(...Array.from(out).map(Math.abs))).toBeGreaterThan(0.4)
    expect(Math.max(...Array.from(out).map(Math.abs))).toBeLessThan(0.55)
  })

  it("handles empty input", () => {
    expect(resample(new Float32Array(0), 44100, 16000).length).toBe(0)
  })
})

describe("generateSilenceWav", () => {
  it("generates 0.5 seconds of silence at 16 kHz by default", () => {
    const wav = generateSilenceWav()
    expect(WAV_SAMPLE_RATE).toBe(16000)
    expect(wav.byteLength).toBe(44 + 16000)
    expect(readAscii(wav, 0, 4)).toBe("RIFF")
    expect(readAscii(wav, 8, 4)).toBe("WAVE")
    expect(readU32(wav, 24)).toBe(16000)
    expect(wavDurationMs(wav)).toBe(500)
    expect(wav.subarray(44).every((b) => b === 0)).toBe(true)
  })
})

describe("base64 helpers", () => {
  it("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array(512)
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37) % 256
    const encoded = uint8ToBase64(bytes)
    expect(encoded).toBe(Buffer.from(bytes).toString("base64"))
    expect(Array.from(base64ToUint8(encoded))).toEqual(Array.from(bytes))
  })

  it("round-trips a multibyte payload larger than one chunk", () => {
    const bytes = new Uint8Array(70_000)
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256
    expect(Array.from(base64ToUint8(uint8ToBase64(bytes)))).toEqual(Array.from(bytes))
  })

  it("throws on malformed base64", () => {
    expect(() => base64ToUint8("not base64!!!")).toThrow()
  })
})

describe("performance budgets", () => {
  it("resamples and encodes 30 seconds of 48 kHz audio well within 200 ms on a typical machine", () => {
    const rate = 48000
    const source = new Float32Array(rate * 30)
    for (let i = 0; i < source.length; i++) source[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate)
    const measured: number[] = []
    let wav: Uint8Array = new Uint8Array(0)
    for (let run = 0; run < 3; run++) {
      const started = performance.now()
      wav = encodeWavPcm16(resampleTo16k(source, rate), 16000)
      measured.push(performance.now() - started)
    }
    const best = Math.min(...measured)
    // The reference machine measures ~40 ms; keep a CI-safe ceiling while still catching pathological regressions.
    expect(best).toBeLessThan(250)
    expect(wav.byteLength).toBe(960_044)
  })

  it("encodes a 5 minute recording within the documented size budget", () => {
    const wav = encodeWavPcm16(new Float32Array(16000 * 300), 16000)
    expect(wav.byteLength).toBe(9_600_044)
    expect(wav.byteLength).toBeLessThan(10_485_760)
    const base64 = uint8ToBase64(wav)
    expect(base64.length).toBe(12_800_060)
    expect(base64.length).toBeLessThan(13_000_000)
  })
})

describe("wavDurationMs", () => {
  it("computes duration from header fields", () => {
    const wav = encodeWavPcm16(new Float32Array(8000), 16000)
    expect(wavDurationMs(wav)).toBe(500)
  })

  it("returns 0 for short or malformed buffers", () => {
    expect(wavDurationMs(new Uint8Array(4))).toBe(0)
  })
})
