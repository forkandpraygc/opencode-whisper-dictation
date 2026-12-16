import { describe, expect, it } from "vitest"
import {
  credentialStatusKey,
  describeConnectionResult,
  toSettingsDraft,
  validateSettingsDraft,
  type SettingsDraft,
} from "../../src/gui/settings-draft"
import type { ConnectionCheckResult, PublicSettings } from "../../src/shared/contract"

const publicSettings: PublicSettings = {
  serverUrl: "http://192.168.1.10:8080",
  protocol: "openai",
  model: "whisper-1",
  language: "ru",
  maxDurationMs: 300_000,
  timeoutMs: 30_000,
  hasCredential: true,
  credentialPersisted: true,
}

function draft(overrides: Partial<SettingsDraft> = {}): SettingsDraft {
  return {
    serverUrl: "http://192.168.1.10:8080",
    protocol: "openai",
    model: "whisper-1",
    language: "ru",
    maxDurationMs: "300",
    timeoutMs: "30",
    ...overrides,
  }
}

describe("toSettingsDraft", () => {
  it("converts persisted settings to editable string fields", () => {
    expect(toSettingsDraft(publicSettings)).toEqual({
      serverUrl: "http://192.168.1.10:8080",
      protocol: "openai",
      model: "whisper-1",
      language: "ru",
      maxDurationMs: "300",
      timeoutMs: "30",
    })
  })

  it("never includes credential fields in the draft", () => {
    const keys = Object.keys(toSettingsDraft(publicSettings))
    expect(keys.sort()).toEqual(["language", "maxDurationMs", "model", "protocol", "serverUrl", "timeoutMs"])
    expect(JSON.stringify(toSettingsDraft(publicSettings))).not.toContain("hasCredential")
    expect(JSON.stringify(toSettingsDraft(publicSettings))).not.toContain("credential")
  })

  it("renders non-whole-second values as seconds strings", () => {
    const out = toSettingsDraft({ ...publicSettings, maxDurationMs: 1500, timeoutMs: 2000 })
    expect(out.maxDurationMs).toBe("1.5")
    expect(out.timeoutMs).toBe("2")
  })
})

describe("validateSettingsDraft", () => {
  it("accepts valid drafts and returns normalized Settings in milliseconds", () => {
    const result = validateSettingsDraft(
      draft({ serverUrl: "  http://192.168.1.10:8080/  ", model: "  whisper-1  ", maxDurationMs: "300", timeoutMs: "30" }),
    )
    expect(result).toEqual({
      ok: true,
      settings: {
        serverUrl: "http://192.168.1.10:8080",
        protocol: "openai",
        model: "whisper-1",
        language: "ru",
        maxDurationMs: 300_000,
        timeoutMs: 30_000,
      },
    })
  })

  it("accepts the lower and upper bounds in seconds", () => {
    expect(validateSettingsDraft(draft({ maxDurationMs: "1", timeoutMs: "1" })).ok).toBe(true)
    expect(validateSettingsDraft(draft({ maxDurationMs: "300", timeoutMs: "300" })).ok).toBe(true)
  })

  it("reports field-keyed i18n error keys for invalid values", () => {
    const cases: Array<[Partial<SettingsDraft>, keyof SettingsDraft, string]> = [
      [{ serverUrl: "" }, "serverUrl", "settings.validation.serverUrl"],
      [{ serverUrl: "ftp://host" }, "serverUrl", "settings.validation.serverUrl"],
      [{ model: "" }, "model", "settings.validation.model"],
      [{ model: "m".repeat(201) }, "model", "settings.validation.model"],
      [{ protocol: "other" as any }, "protocol", "settings.validation.protocol"],
      [{ language: "xx" as any }, "language", "settings.validation.language"],
      [{ maxDurationMs: "0" }, "maxDurationMs", "settings.validation.maxDurationMs"],
      [{ maxDurationMs: "301" }, "maxDurationMs", "settings.validation.maxDurationMs"],
      [{ maxDurationMs: "abc" }, "maxDurationMs", "settings.validation.maxDurationMs"],
      [{ maxDurationMs: "0.5" }, "maxDurationMs", "settings.validation.maxDurationMs"],
      [{ maxDurationMs: "1.2345" }, "maxDurationMs", "settings.validation.maxDurationMs"],
      [{ timeoutMs: "0.5" }, "timeoutMs", "settings.validation.timeoutMs"],
      [{ timeoutMs: "301" }, "timeoutMs", "settings.validation.timeoutMs"],
      [{ timeoutMs: "" }, "timeoutMs", "settings.validation.timeoutMs"],
    ]
    for (const [override, field, key] of cases) {
      const result = validateSettingsDraft(draft(override))
      expect(result.ok, `${field}=${JSON.stringify(override)}`).toBe(false)
      if (!result.ok) {
        expect(result.errors[field], `${field}=${JSON.stringify(override)}`).toBe(key)
      }
    }
  })

  it("collects multiple errors at once", () => {
    const result = validateSettingsDraft(draft({ serverUrl: "", model: "", timeoutMs: "x" }))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(["model", "serverUrl", "timeoutMs"])
    }
  })
})

describe("credentialStatusKey", () => {
  it("maps the two credential flags to a status message key", () => {
    expect(credentialStatusKey({ ...publicSettings, hasCredential: false, credentialPersisted: false })).toBe(
      "settings.credential.notSaved",
    )
    expect(credentialStatusKey({ ...publicSettings, hasCredential: true, credentialPersisted: false })).toBe(
      "settings.credential.memoryOnly",
    )
    expect(credentialStatusKey({ ...publicSettings, hasCredential: true, credentialPersisted: true })).toBe(
      "settings.credential.saved",
    )
  })
})

describe("describeConnectionResult", () => {
  const base: ConnectionCheckResult = { ok: true, code: "reachable", status: 200, latencyMs: 42, message: "ok" }

  it("maps a reachable result to success", () => {
    expect(describeConnectionResult(base)).toEqual({
      ok: true,
      tone: "success",
      messageKey: "settings.connection.success",
      status: 200,
      latencyMs: 42,
    })
  })

  it("maps every failure code to its message key and error tone", () => {
    const cases: Array<[ConnectionCheckResult["code"], string]> = [
      ["auth", "settings.connection.auth"],
      ["unreachable", "settings.connection.unreachable"],
      ["timeout", "settings.connection.timeout"],
      ["server_error", "settings.connection.server_error"],
      ["bad_response", "settings.connection.bad_response"],
      ["invalid_config", "settings.connection.invalid_config"],
    ]
    for (const [code, key] of cases) {
      const result = describeConnectionResult({ ok: false, code, message: "failure" })
      expect(result.ok).toBe(false)
      expect(result.tone).toBe("error")
      expect(result.messageKey).toBe(key)
      expect(result.status).toBeUndefined()
      expect(result.latencyMs).toBeUndefined()
    }
  })

  it("passes through optional status and latency", () => {
    expect(
      describeConnectionResult({ ok: false, code: "auth", status: 401, latencyMs: 12, message: "rejected" }),
    ).toMatchObject({ ok: false, tone: "error", messageKey: "settings.connection.auth", status: 401, latencyMs: 12 })
  })
})
