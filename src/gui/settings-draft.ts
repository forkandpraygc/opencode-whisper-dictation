import type { ConnectionCheckResult, PublicSettings } from "../shared/contract"
import {
  validateSettings,
  type Language,
  type Protocol,
  type Settings,
} from "../shared/settings"

export interface SettingsDraft {
  serverUrl: string
  protocol: Protocol
  model: string
  language: Language
  maxDurationMs: string
  timeoutMs: string
}

export type SettingsDraftErrors = Partial<Record<keyof SettingsDraft, string>>

export type SettingsDraftValidation =
  | { ok: true; settings: Settings }
  | { ok: false; errors: SettingsDraftErrors }

export type CredentialStatusKey =
  | "settings.credential.saved"
  | "settings.credential.memoryOnly"
  | "settings.credential.notSaved"

export interface ConnectionResultView {
  ok: boolean
  tone: "success" | "error"
  messageKey:
    | "settings.connection.success"
    | "settings.connection.auth"
    | "settings.connection.unreachable"
    | "settings.connection.timeout"
    | "settings.connection.server_error"
    | "settings.connection.bad_response"
    | "settings.connection.invalid_config"
  status?: number
  latencyMs?: number
}

export const credentialStatusKeys: readonly CredentialStatusKey[] = [
  "settings.credential.saved",
  "settings.credential.memoryOnly",
  "settings.credential.notSaved",
]

export const CONNECTION_MESSAGE_KEYS: Record<ConnectionCheckResult["code"], ConnectionResultView["messageKey"]> = {
  reachable: "settings.connection.success",
  auth: "settings.connection.auth",
  unreachable: "settings.connection.unreachable",
  timeout: "settings.connection.timeout",
  server_error: "settings.connection.server_error",
  bad_response: "settings.connection.bad_response",
  invalid_config: "settings.connection.invalid_config",
}

function millisecondsToSecondsString(ms: number): string {
  if (!Number.isFinite(ms)) return ""
  return String(ms / 1000)
}

export function toSettingsDraft(settings: PublicSettings): SettingsDraft {
  return {
    serverUrl: settings.serverUrl,
    protocol: settings.protocol,
    model: settings.model,
    language: settings.language,
    maxDurationMs: millisecondsToSecondsString(settings.maxDurationMs),
    timeoutMs: millisecondsToSecondsString(settings.timeoutMs),
  }
}

function parseSecondsToMs(value: string): number {
  if (typeof value !== "string") return Number.NaN
  const trimmed = value.trim()
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) return Number.NaN
  const seconds = Number(trimmed)
  if (!Number.isFinite(seconds)) return Number.NaN
  const ms = Math.round(seconds * 1000)
  return Number.isInteger(ms) ? ms : Number.NaN
}

export function validateSettingsDraft(draft: SettingsDraft): SettingsDraftValidation {
  const raw = {
    serverUrl: draft.serverUrl,
    protocol: draft.protocol,
    model: draft.model,
    language: draft.language,
    maxDurationMs: parseSecondsToMs(draft.maxDurationMs),
    timeoutMs: parseSecondsToMs(draft.timeoutMs),
  }
  const validation = validateSettings(raw)
  if (!validation.ok) {
    return { ok: false, errors: validation.errors as SettingsDraftErrors }
  }
  return { ok: true, settings: validation.settings }
}

export function credentialStatusKey(settings: PublicSettings): CredentialStatusKey {
  if (!settings.hasCredential) return "settings.credential.notSaved"
  return settings.credentialPersisted ? "settings.credential.saved" : "settings.credential.memoryOnly"
}

export function describeConnectionResult(result: ConnectionCheckResult): ConnectionResultView {
  return {
    ok: result.ok,
    tone: result.ok ? "success" : "error",
    messageKey: CONNECTION_MESSAGE_KEYS[result.code],
    ...(result.status !== undefined ? { status: result.status } : {}),
    ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
  }
}
