import { base64ToUint8, generateSilenceWav } from "./audio/wav"
import type { ConnectionCheckResult, TranscribeInput, TranscribeResult } from "./contract"
import { PROTOCOL_MESSAGES, requestTranscription, type RequestOutcome } from "./protocol"
import { LIMITS, isAllowedLanguage, validateSettings, type Settings } from "./settings"

export interface TranscriptionServiceDeps {
  getSettings: () => Settings
  getCredential: () => string | undefined
  fetchImpl?: typeof fetch
  now?: () => number
  generateSilence?: () => Uint8Array
}

export interface TranscriptionService {
  transcribe(input: TranscribeInput, options?: { signal?: AbortSignal }): Promise<TranscribeResult>
  checkConnection(): Promise<ConnectionCheckResult>
}

function failure(code: Extract<TranscribeResult, { ok: false }>["code"], message: string, status?: number): TranscribeResult {
  return status === undefined ? { ok: false, code, message } : { ok: false, code, message, status }
}

function isValidWav(bytes: Uint8Array): boolean {
  if (bytes.byteLength <= 44) return false
  const riff = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
  const wave = bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  return riff && wave
}

function mapProbeCode(code: Extract<RequestOutcome, { ok: false }>["code"]): ConnectionCheckResult["code"] {
  switch (code) {
    case "timeout":
    case "auth":
    case "unreachable":
    case "server_error":
    case "bad_response":
    case "invalid_config":
      return code
    default:
      return "server_error"
  }
}

export function createTranscriptionService(deps: TranscriptionServiceDeps): TranscriptionService {
  const now = deps.now ?? (() => Date.now())

  async function transcribe(input: TranscribeInput, options?: { signal?: AbortSignal }): Promise<TranscribeResult> {
    const validation = validateSettings(deps.getSettings())
    if (!validation.ok) return failure("invalid_config", PROTOCOL_MESSAGES.invalid_config)
    const settings = validation.settings

    if (input.mime !== "audio/wav") return failure("invalid_input", PROTOCOL_MESSAGES.invalid_input)

    const effectiveLanguage = input.language !== undefined ? input.language : settings.language
    if (!isAllowedLanguage(effectiveLanguage)) return failure("invalid_config", PROTOCOL_MESSAGES.invalid_config)

    let audio: Uint8Array
    try {
      audio = base64ToUint8(input.audioBase64)
    } catch {
      return failure("invalid_input", PROTOCOL_MESSAGES.invalid_input)
    }
    if (audio.byteLength > LIMITS.maxAudioBytes || !isValidWav(audio)) {
      return failure("invalid_input", PROTOCOL_MESSAGES.invalid_input)
    }

    const outcome = await requestTranscription({
      settings,
      audio,
      language: effectiveLanguage,
      credential: deps.getCredential(),
      signal: options?.signal,
      fetchImpl: deps.fetchImpl,
    })

    if (outcome.ok) return { ok: true, text: outcome.text }
    return failure(outcome.code, outcome.message, outcome.status)
  }

  async function checkConnection(): Promise<ConnectionCheckResult> {
    const validation = validateSettings(deps.getSettings())
    if (!validation.ok) {
      return { ok: false, code: "invalid_config", message: PROTOCOL_MESSAGES.invalid_config }
    }
    const settings = validation.settings
    const silentWav = (deps.generateSilence ?? (() => generateSilenceWav(500)))()
    const started = now()
    const outcome = await requestTranscription({
      settings,
      audio: silentWav,
      language: "",
      credential: deps.getCredential(),
      fetchImpl: deps.fetchImpl,
    })
    const latencyMs = Math.max(0, Math.round(now() - started))

    if (outcome.ok) {
      return {
        ok: true,
        code: "reachable",
        status: outcome.status,
        latencyMs,
        message: "Whisper server is reachable.",
      }
    }

    return {
      ok: false,
      code: mapProbeCode(outcome.code),
      ...(outcome.status !== undefined ? { status: outcome.status } : {}),
      latencyMs,
      message: outcome.message,
    }
  }

  return { transcribe, checkConnection }
}
