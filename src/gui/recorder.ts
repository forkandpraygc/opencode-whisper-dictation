import { downmixToMono, encodeWavPcm16, resampleTo16k, WAV_SAMPLE_RATE } from "../shared/audio/wav"

export type RecorderErrorCode = "mic_denied" | "no_mic" | "capture_failed" | "unsupported" | "cancelled"

export class RecorderError extends Error {
  readonly code: RecorderErrorCode

  constructor(code: RecorderErrorCode, message?: string) {
    super(message ?? code)
    this.name = "RecorderError"
    this.code = code
  }
}

export interface ActiveRecording {
  readonly startedAt: number
  elapsedMs(): number
  stop(): Promise<Uint8Array>
  cancel(): void
}

function mapMediaError(error: unknown): RecorderError {
  const name = typeof error === "object" && error !== null ? String((error as { name?: unknown }).name ?? "") : ""
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return new RecorderError("mic_denied", "Microphone permission was denied.")
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return new RecorderError("no_mic", "No microphone was found.")
  }
  return new RecorderError("capture_failed", error instanceof Error ? error.message : "Microphone capture failed.")
}

export async function encodeRecordedBlob(blob: Blob): Promise<Uint8Array> {
  const AudioContextCtor: typeof AudioContext | undefined =
    globalThis.AudioContext ??
    (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextCtor) {
    throw new RecorderError("unsupported", "Audio decoding is not available in this client.")
  }
  const audioContext = new AudioContextCtor()
  try {
    const arrayBuffer = await blob.arrayBuffer()
    const decoded = await audioContext.decodeAudioData(arrayBuffer)
    const channels: Float32Array[] = []
    for (let i = 0; i < decoded.numberOfChannels; i++) {
      channels.push(decoded.getChannelData(i))
    }
    const mono = downmixToMono(channels)
    const resampled = resampleTo16k(mono, decoded.sampleRate)
    return encodeWavPcm16(resampled, WAV_SAMPLE_RATE)
  } catch (error) {
    if (error instanceof RecorderError) throw error
    throw new RecorderError("capture_failed", "Recorded audio could not be processed.")
  } finally {
    try {
      await audioContext.close()
    } catch {
      // Ignore cleanup failures.
    }
  }
}

export async function startRecording(): Promise<ActiveRecording> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new RecorderError("unsupported", "Microphone capture is not available in this client.")
  }
  if (typeof MediaRecorder === "undefined") {
    throw new RecorderError("unsupported", "MediaRecorder is not available in this client.")
  }

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
  } catch (error) {
    throw mapMediaError(error)
  }

  const stopTracks = () => {
    for (const track of stream.getTracks()) {
      try {
        track.stop()
      } catch {
        // Ignore cleanup failures.
      }
    }
  }

  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream)
  } catch (error) {
    stopTracks()
    throw new RecorderError("capture_failed", error instanceof Error ? error.message : "Could not start recording.")
  }

  const chunks: Blob[] = []
  const startedAt = Date.now()
  let cancelled = false
  let stopped = false
  let stopPromise: Promise<Uint8Array> | undefined

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data)
  }

  try {
    recorder.start()
  } catch (error) {
    stopTracks()
    throw new RecorderError("capture_failed", error instanceof Error ? error.message : "Could not start recording.")
  }

  const stop = (): Promise<Uint8Array> => {
    if (stopPromise) return stopPromise
    stopped = true
    stopPromise = new Promise<Uint8Array>((resolve, reject) => {
      const finalize = () => {
        stopTracks()
        if (cancelled) {
          reject(new RecorderError("cancelled", "Recording was cancelled."))
          return
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" })
        encodeRecordedBlob(blob).then(resolve, reject)
      }
      if (recorder.state === "inactive") {
        finalize()
        return
      }
      recorder.onstop = finalize
      recorder.onerror = () => {
        stopTracks()
        reject(new RecorderError("capture_failed", "Recording failed."))
      }
      try {
        recorder.stop()
      } catch (error) {
        stopTracks()
        reject(new RecorderError("capture_failed", error instanceof Error ? error.message : "Recording failed."))
      }
    })
    return stopPromise
  }

  const cancel = () => {
    if (cancelled) return
    cancelled = true
    if (!stopped) {
      stopped = true
      try {
        if (recorder.state !== "inactive") recorder.stop()
      } catch {
        // Ignore stop failures during cancel.
      }
    }
    stopTracks()
    chunks.length = 0
  }

  return {
    startedAt,
    elapsedMs: () => Date.now() - startedAt,
    stop,
    cancel,
  }
}
