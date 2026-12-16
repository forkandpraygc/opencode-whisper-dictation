import { Schema } from "effect"

export const PROTOCOLS = ["openai", "inference"] as const
export type Protocol = (typeof PROTOCOLS)[number]

export const LANGUAGE_CODES = [
  "ru",
  "en",
  "uk",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "pl",
  "tr",
  "nl",
  "cs",
  "sv",
  "da",
  "fi",
  "no",
  "el",
  "he",
  "ar",
  "hi",
  "zh",
  "ja",
  "ko",
] as const

export const LANGUAGE_VALUES = ["", ...LANGUAGE_CODES] as const
export type Language = (typeof LANGUAGE_VALUES)[number]

export const LIMITS = {
  maxUrlLength: 2048,
  maxModelLength: 200,
  minDurationMs: 1000,
  maxDurationMs: 300_000,
  minTimeoutMs: 1000,
  maxTimeoutMs: 300_000,
  minRecordingMs: 300,
  maxAudioBytes: 10_485_760,
} as const

export const ProtocolSchema = Schema.Literals(PROTOCOLS)
export const LanguageSchema = Schema.Literals(LANGUAGE_VALUES)

const settingsFields = {
  serverUrl: Schema.String,
  protocol: ProtocolSchema,
  model: Schema.String,
  language: LanguageSchema,
  maxDurationMs: Schema.Number,
  timeoutMs: Schema.Number,
}

export const SettingsSchema = Schema.Struct(settingsFields)

export const PublicSettingsSchema = Schema.Struct({
  ...settingsFields,
  hasCredential: Schema.Boolean,
  credentialPersisted: Schema.Boolean,
})

export type Settings = typeof SettingsSchema.Type
export type PublicSettings = typeof PublicSettingsSchema.Type

export const DEFAULT_SETTINGS: Settings = {
  serverUrl: "",
  protocol: "openai",
  model: "whisper-1",
  language: "",
  maxDurationMs: 300_000,
  timeoutMs: 30_000,
}

export interface CredentialSnapshot {
  hasCredential: boolean
  credentialPersisted: boolean
}

export const NO_CREDENTIAL: CredentialSnapshot = {
  hasCredential: false,
  credentialPersisted: false,
}

export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  ...DEFAULT_SETTINGS,
  ...NO_CREDENTIAL,
}

export const VALIDATION_MESSAGE_KEYS = {
  serverUrl: "settings.validation.serverUrl",
  protocol: "settings.validation.protocol",
  model: "settings.validation.model",
  language: "settings.validation.language",
  maxDurationMs: "settings.validation.maxDurationMs",
  timeoutMs: "settings.validation.timeoutMs",
} as const satisfies Record<keyof Settings, string>

export type SettingsValidationErrors = Partial<Record<keyof Settings, string>>

export type SettingsValidationResult =
  | { ok: true; settings: Settings }
  | { ok: false; errors: SettingsValidationErrors; message: string }

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, "")
}

export function isValidServerUrl(url: string): boolean {
  const normalized = normalizeServerUrl(url)
  if (!normalized || normalized.length > LIMITS.maxUrlLength) return false
  let parsed: URL
  try {
    parsed = new URL(normalized)
  } catch {
    return false
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
  return parsed.hostname.length > 0
}

export function normalizeSettings(input: Settings): Settings {
  return {
    ...input,
    serverUrl: typeof input.serverUrl === "string" ? normalizeServerUrl(input.serverUrl) : input.serverUrl,
    model: typeof input.model === "string" ? input.model.trim() : input.model,
  }
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
}

export function validateSettings(input: unknown): SettingsValidationResult {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Partial<Settings>
  const errors: SettingsValidationErrors = {}

  if (typeof raw.serverUrl !== "string" || !isValidServerUrl(raw.serverUrl)) {
    errors.serverUrl = VALIDATION_MESSAGE_KEYS.serverUrl
  }
  if (typeof raw.protocol !== "string" || !(PROTOCOLS as readonly string[]).includes(raw.protocol)) {
    errors.protocol = VALIDATION_MESSAGE_KEYS.protocol
  }
  if (
    typeof raw.model !== "string" ||
    raw.model.trim().length === 0 ||
    raw.model.trim().length > LIMITS.maxModelLength
  ) {
    errors.model = VALIDATION_MESSAGE_KEYS.model
  }
  if (typeof raw.language !== "string" || !(LANGUAGE_VALUES as readonly string[]).includes(raw.language)) {
    errors.language = VALIDATION_MESSAGE_KEYS.language
  }
  if (!isIntegerInRange(raw.maxDurationMs, LIMITS.minDurationMs, LIMITS.maxDurationMs)) {
    errors.maxDurationMs = VALIDATION_MESSAGE_KEYS.maxDurationMs
  }
  if (!isIntegerInRange(raw.timeoutMs, LIMITS.minTimeoutMs, LIMITS.maxTimeoutMs)) {
    errors.timeoutMs = VALIDATION_MESSAGE_KEYS.timeoutMs
  }

  const keys = Object.keys(errors) as Array<keyof Settings>
  if (keys.length > 0) {
    return { ok: false, errors, message: errors[keys[0]!]! }
  }

  const normalized = normalizeSettings(raw as Settings)
  return { ok: true, settings: normalized }
}

export function applyOptionDefaults(base: Settings, options: unknown): Settings | undefined {
  if (typeof options !== "object" || options === null || Array.isArray(options)) return undefined
  const raw = options as Record<string, unknown>
  const candidate: Record<string, unknown> = { ...base }
  let touched = false
  for (const key of ["serverUrl", "protocol", "model", "language", "maxDurationMs", "timeoutMs"] as const) {
    if (!(key in raw) || raw[key] === undefined) continue
    const value = raw[key]
    if (key === "maxDurationMs" || key === "timeoutMs") {
      if (typeof value !== "number") return undefined
      candidate[key] = value
    } else {
      if (typeof value !== "string") return undefined
      candidate[key] = value
    }
    touched = true
  }
  if (!touched) return undefined
  const validation = validateSettings(candidate)
  if (!validation.ok) return undefined
  return validation.settings
}

export function toPublicSettings(settings: Settings, snapshot: CredentialSnapshot): PublicSettings {
  return {
    serverUrl: settings.serverUrl,
    protocol: settings.protocol,
    model: settings.model,
    language: settings.language,
    maxDurationMs: settings.maxDurationMs,
    timeoutMs: settings.timeoutMs,
    hasCredential: snapshot.hasCredential,
    credentialPersisted: snapshot.credentialPersisted,
  }
}

export function isAllowedLanguage(value: unknown): value is Language {
  return typeof value === "string" && (LANGUAGE_VALUES as readonly string[]).includes(value)
}
