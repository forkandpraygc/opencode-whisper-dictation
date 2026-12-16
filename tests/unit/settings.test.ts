import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  DEFAULT_SETTINGS,
  LANGUAGE_CODES,
  LANGUAGE_VALUES,
  LIMITS,
  PROTOCOLS,
  SettingsSchema,
  PublicSettingsSchema,
  applyOptionDefaults,
  normalizeSettings,
  toPublicSettings,
  validateSettings,
} from "../../src/shared/settings"
import { CONNECTION_CHECK_CODES, TRANSCRIPTION_ERROR_CODES } from "../../src/shared/errors"

const valid = {
  serverUrl: "http://192.168.1.10:8080",
  protocol: "openai" as const,
  model: "whisper-1",
  language: "ru" as const,
  maxDurationMs: 300_000,
  timeoutMs: 30_000,
}

function errorsOf(input: unknown): Record<string, string> {
  const result = validateSettings(input as any)
  expect(result.ok).toBe(false)
  return result.ok ? {} : result.errors
}

describe("defaults and literals", () => {
  it("defines the documented defaults", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      serverUrl: "",
      protocol: "openai",
      model: "whisper-1",
      language: "",
      maxDurationMs: 300_000,
      timeoutMs: 30_000,
    })
  })

  it("exposes both protocols and the documented language codes", () => {
    expect([...PROTOCOLS]).toEqual(["openai", "inference"])
    expect(LANGUAGE_VALUES[0]).toBe("")
    expect([...LANGUAGE_CODES]).toEqual([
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
    ])
  })

  it("exposes bounds matching the data model", () => {
    expect(LIMITS.minDurationMs).toBe(1000)
    expect(LIMITS.maxDurationMs).toBe(300_000)
    expect(LIMITS.minTimeoutMs).toBe(1000)
    expect(LIMITS.maxTimeoutMs).toBe(300_000)
    expect(LIMITS.maxUrlLength).toBe(2048)
    expect(LIMITS.maxModelLength).toBe(200)
  })

  it("declares error codes from the contracts", () => {
    expect(TRANSCRIPTION_ERROR_CODES).toContain("invalid_config")
    expect(TRANSCRIPTION_ERROR_CODES).toContain("aborted")
    expect(CONNECTION_CHECK_CODES).toContain("reachable")
    expect(CONNECTION_CHECK_CODES).not.toContain("aborted")
  })
})

describe("validateSettings", () => {
  it("accepts and normalizes valid settings", () => {
    const result = validateSettings({
      ...valid,
      serverUrl: "  http://192.168.1.10:8080///  ",
      model: "  whisper-1  ",
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.settings.serverUrl).toBe("http://192.168.1.10:8080")
      expect(result.settings.model).toBe("whisper-1")
    }
  })

  it("accepts verbatim endpoint URLs and https URLs", () => {
    for (const serverUrl of [
      "https://whisper.example.com",
      "https://whisper.example.com/v1/audio/transcriptions",
      "http://localhost:8080/inference",
      "http://[::1]:8080",
    ]) {
      const result = validateSettings({ ...valid, serverUrl })
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.settings.serverUrl).toBe(serverUrl)
    }
  })

  it("rejects a missing or invalid server URL", () => {
    expect(errorsOf({ ...valid, serverUrl: "" })).toHaveProperty("serverUrl")
    expect(errorsOf({ ...valid, serverUrl: "   " })).toHaveProperty("serverUrl")
    expect(errorsOf({ ...valid, serverUrl: "not a url" })).toHaveProperty("serverUrl")
    expect(errorsOf({ ...valid, serverUrl: "ftp://host" })).toHaveProperty("serverUrl")
    expect(errorsOf({ ...valid, serverUrl: "ws://host" })).toHaveProperty("serverUrl")
    expect(errorsOf({ ...valid, serverUrl: "http://" })).toHaveProperty("serverUrl")
    expect(errorsOf({ ...valid, serverUrl: `http://host/${"a".repeat(2049)}` })).toHaveProperty("serverUrl")
  })

  it("rejects unsupported protocols", () => {
    expect(errorsOf({ ...valid, protocol: "other" })).toHaveProperty("protocol")
  })

  it("validates model length", () => {
    expect(errorsOf({ ...valid, model: "" })).toHaveProperty("model")
    expect(errorsOf({ ...valid, model: "   " })).toHaveProperty("model")
    expect(errorsOf({ ...valid, model: "m".repeat(201) })).toHaveProperty("model")
    expect(validateSettings({ ...valid, model: "m".repeat(200) }).ok).toBe(true)
  })

  it("validates language against the allowed set and auto", () => {
    for (const language of LANGUAGE_VALUES) {
      expect(validateSettings({ ...valid, language }).ok).toBe(true)
    }
    expect(errorsOf({ ...valid, language: "xx" })).toHaveProperty("language")
    expect(errorsOf({ ...valid, language: "auto" })).toHaveProperty("language")
    expect(errorsOf({ ...valid, language: "russian" })).toHaveProperty("language")
  })

  it("validates numeric bounds and integer values", () => {
    for (const field of ["maxDurationMs", "timeoutMs"] as const) {
      expect(errorsOf({ ...valid, [field]: 999 })).toHaveProperty(field)
      expect(errorsOf({ ...valid, [field]: 300_001 })).toHaveProperty(field)
      expect(errorsOf({ ...valid, [field]: 1500.5 })).toHaveProperty(field)
      expect(errorsOf({ ...valid, [field]: Number.NaN })).toHaveProperty(field)
      expect(errorsOf({ ...valid, [field]: "30000" })).toHaveProperty(field)
      expect(validateSettings({ ...valid, [field]: 1000 }).ok).toBe(true)
      expect(validateSettings({ ...valid, [field]: 300_000 }).ok).toBe(true)
    }
  })

  it("returns a human-readable summary message on failure", () => {
    const result = validateSettings({ ...valid, serverUrl: "ftp://host" } as any)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(typeof result.message).toBe("string")
      expect(result.message.length).toBeGreaterThan(0)
    }
  })
})

describe("normalizeSettings", () => {
  it("trims whitespace and trailing slashes", () => {
    const normalized = normalizeSettings({
      ...valid,
      serverUrl: " http://host:8080/base/ ",
      model: " whisper-1 ",
    })
    expect(normalized.serverUrl).toBe("http://host:8080/base")
    expect(normalized.model).toBe("whisper-1")
  })

  it("keeps root URLs without a trailing slash", () => {
    expect(normalizeSettings({ ...valid, serverUrl: "http://host:8080/" }).serverUrl).toBe("http://host:8080")
    expect(normalizeSettings({ ...valid, serverUrl: "http://host:8080" }).serverUrl).toBe("http://host:8080")
  })
})

describe("applyOptionDefaults", () => {
  it("returns undefined when no usable options are provided", () => {
    expect(applyOptionDefaults({ ...valid }, undefined)).toBeUndefined()
    expect(applyOptionDefaults({ ...valid }, null)).toBeUndefined()
    expect(applyOptionDefaults({ ...valid }, {})).toBeUndefined()
    expect(applyOptionDefaults({ ...valid }, { unrelated: "x" })).toBeUndefined()
  })

  it("fills a base config from plugin options and normalizes it", () => {
    const result = applyOptionDefaults(DEFAULT_SETTINGS, {
      serverUrl: "  http://127.0.0.1:18080/ ",
      protocol: "openai",
      model: "whisper-1",
      language: "ru",
      maxDurationMs: 60_000,
      timeoutMs: 90_000,
      ignored: "value",
    })
    expect(result).toEqual({
      serverUrl: "http://127.0.0.1:18080",
      protocol: "openai",
      model: "whisper-1",
      language: "ru",
      maxDurationMs: 60_000,
      timeoutMs: 90_000,
    })
  })

  it("keeps base fields that are not present in the options", () => {
    const base = { ...valid, language: "en" as const, timeoutMs: 45_000 }
    const result = applyOptionDefaults(base, { serverUrl: "https://whisper.example.com", maxDurationMs: 120_000 })
    expect(result).toEqual({
      ...base,
      serverUrl: "https://whisper.example.com",
      maxDurationMs: 120_000,
    })
  })

  it("rejects the whole option set if any provided value is invalid", () => {
    for (const options of [
      { serverUrl: "ftp://host" },
      { serverUrl: "" },
      { serverUrl: 42 },
      { protocol: "other" },
      { language: "xx" },
      { model: "" },
      { model: "m".repeat(201) },
      { maxDurationMs: "60000" },
      { maxDurationMs: 60_000.5 },
      { timeoutMs: 500 },
      { timeoutMs: 300_001 },
    ]) {
      expect(applyOptionDefaults({ ...valid }, options), JSON.stringify(options)).toBeUndefined()
    }
  })

  it("returns settings unchanged when valid options match the base", () => {
    expect(applyOptionDefaults({ ...valid }, { serverUrl: valid.serverUrl })).toEqual(valid)
  })
})

describe("toPublicSettings", () => {
  it("adds only credential presence flags and never any token", () => {
    const pub = toPublicSettings(valid, { hasCredential: true, credentialPersisted: false })
    expect(pub).toEqual({ ...valid, hasCredential: true, credentialPersisted: false })
    expect(Object.keys(pub).sort()).toEqual(
      [
        "credentialPersisted",
        "hasCredential",
        "language",
        "maxDurationMs",
        "model",
        "protocol",
        "serverUrl",
        "timeoutMs",
      ].sort(),
    )
    expect(JSON.stringify(pub)).not.toContain("token")
  })

  it("keeps the two credential flags independent", () => {
    expect(toPublicSettings(valid, { hasCredential: false, credentialPersisted: false })).toMatchObject({
      hasCredential: false,
      credentialPersisted: false,
    })
    expect(toPublicSettings(valid, { hasCredential: true, credentialPersisted: true })).toMatchObject({
      hasCredential: true,
      credentialPersisted: true,
    })
  })
})

// Schema round-trip checks (separate to keep test names focused)
describe("SettingsSchema and PublicSettingsSchema", () => {
  it("decode valid values", () => {
    expect(Schema.decodeUnknownSync(SettingsSchema)(valid)).toEqual(valid)
    expect(
      Schema.decodeUnknownSync(PublicSettingsSchema)({
        ...valid,
        hasCredential: false,
        credentialPersisted: false,
      }),
    ).toEqual({ ...valid, hasCredential: false, credentialPersisted: false })
  })

  it("reject malformed values", () => {
    expect(() => Schema.decodeUnknownSync(SettingsSchema)({ ...valid, protocol: "bad" })).toThrow()
    expect(() => Schema.decodeUnknownSync(SettingsSchema)({ ...valid, language: "xx" })).toThrow()
    expect(() => Schema.decodeUnknownSync(SettingsSchema)({ ...valid, timeoutMs: "30000" })).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(PublicSettingsSchema)({ ...valid, hasCredential: "yes", credentialPersisted: false }),
    ).toThrow()
  })
})
