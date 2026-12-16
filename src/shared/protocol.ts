import type { Protocol, Settings } from "./settings"
import type { TranscriptionErrorCode } from "./errors"

export interface ProtocolSettings {
  serverUrl: string
  protocol: Protocol
  model: string
  language: Settings["language"]
  timeoutMs: number
}

export interface RequestTranscriptionOptions {
  settings: ProtocolSettings
  audio: Uint8Array
  language?: string
  credential?: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export interface RequestOutcomeSuccess {
  ok: true
  text: string
  status: number
}

export interface RequestOutcomeFailure {
  ok: false
  code: TranscriptionErrorCode
  message: string
  status?: number
}

export type RequestOutcome = RequestOutcomeSuccess | RequestOutcomeFailure

export const PROTOCOL_MESSAGES = {
  invalid_config: "Whisper server is not configured correctly.",
  invalid_input: "Recording could not be processed.",
  unreachable: "Cannot reach the Whisper server.",
  timeout: "Whisper server did not respond in time.",
  aborted: "Dictation cancelled.",
  auth: "Whisper server rejected the access token.",
  notFound: "Endpoint not found. Check the server URL and protocol.",
  bad_response: "Whisper server returned an unexpected response.",
} as const

const KNOWN_ENDPOINT_SUFFIXES = ["/v1/audio/transcriptions", "/inference"]

export function resolveEndpoint(serverUrl: string, protocol: Protocol): string {
  const trimmed = serverUrl.trim().replace(/\/+$/, "")
  if (!trimmed) throw new Error("Server URL is empty")
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error("Server URL is invalid")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Server URL must use http:// or https://")
  }
  if (!url.hostname) throw new Error("Server URL has no host")

  const path = url.pathname.replace(/\/+$/, "")
  if (KNOWN_ENDPOINT_SUFFIXES.some((suffix) => path.endsWith(suffix))) {
    url.hash = ""
    url.pathname = path
    return url.toString().replace(/\/+$/, "")
  }

  const suffix = protocol === "openai" ? "/v1/audio/transcriptions" : "/inference"
  url.hash = ""
  url.pathname = `${path}${suffix}`
  return url.toString()
}

export function buildTranscriptionForm(settings: ProtocolSettings, audio: Uint8Array, language: string): FormData {
  const form = new FormData()
  form.append("file", new Blob([audio as unknown as BlobPart], { type: "audio/wav" }), "audio.wav")
  form.append("response_format", "json")
  if (settings.protocol === "openai") {
    form.append("model", settings.model)
  }
  if (language) {
    form.append("language", language)
  }
  return form
}

function sanitizeExcerpt(body: string, credential?: string): string {
  let text = body.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
  if (credential) {
    text = text.split(credential).join("[redacted]")
  }
  text = text.replace(/\s+/g, " ").trim()
  return text.slice(0, 200)
}

function failure(code: TranscriptionErrorCode, message: string, status?: number): RequestOutcomeFailure {
  return status === undefined ? { ok: false, code, message } : { ok: false, code, message, status }
}

export async function requestTranscription(options: RequestTranscriptionOptions): Promise<RequestOutcome> {
  const { settings, audio, signal, fetchImpl } = options
  const effectiveLanguage = options.language !== undefined ? options.language : settings.language
  const credential = options.credential || undefined

  if (signal?.aborted) {
    return failure("aborted", PROTOCOL_MESSAGES.aborted)
  }

  let endpoint: string
  try {
    endpoint = resolveEndpoint(settings.serverUrl, settings.protocol)
  } catch {
    return failure("invalid_config", PROTOCOL_MESSAGES.invalid_config)
  }

  const form = buildTranscriptionForm(settings, audio, effectiveLanguage)
  const headers: Record<string, string> = {}
  if (credential) headers.Authorization = `Bearer ${credential}`

  const controller = new AbortController()
  let timedOut = false
  const timeoutMs = Number.isFinite(settings.timeoutMs) ? Math.max(1, settings.timeoutMs) : 30_000
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const onCallerAbort = () => controller.abort()
  if (signal) signal.addEventListener("abort", onCallerAbort, { once: true })

  const doFetch = fetchImpl ?? fetch
  let response: Response
  try {
    response = await doFetch(endpoint, {
      method: "POST",
      headers,
      body: form,
      signal: controller.signal,
      redirect: "error",
    })
  } catch {
    if (signal?.aborted) return failure("aborted", PROTOCOL_MESSAGES.aborted)
    if (timedOut) return failure("timeout", PROTOCOL_MESSAGES.timeout)
    return failure("unreachable", PROTOCOL_MESSAGES.unreachable)
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener("abort", onCallerAbort)
  }

  if (response.status === 401 || response.status === 403) {
    return failure("auth", PROTOCOL_MESSAGES.auth, response.status)
  }

  if (response.status === 404) {
    return failure("server_error", PROTOCOL_MESSAGES.notFound, 404)
  }

  if (!response.ok) {
    let excerpt = ""
    try {
      excerpt = sanitizeExcerpt(await response.text(), credential)
    } catch {
      excerpt = ""
    }
    const message = `Whisper server returned HTTP ${response.status}.${excerpt ? ` ${excerpt}` : ""}`
    return failure("server_error", message, response.status)
  }

  let body: string
  try {
    body = await response.text()
  } catch {
    return failure("unreachable", PROTOCOL_MESSAGES.unreachable, response.status)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return failure("bad_response", PROTOCOL_MESSAGES.bad_response, response.status)
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return failure("bad_response", PROTOCOL_MESSAGES.bad_response, response.status)
  }
  const text = (parsed as { text?: unknown }).text
  if (typeof text !== "string") {
    return failure("bad_response", PROTOCOL_MESSAGES.bad_response, response.status)
  }

  return { ok: true, text: text.trim(), status: response.status }
}
