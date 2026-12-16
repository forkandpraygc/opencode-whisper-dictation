import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { generateSilenceWav, uint8ToBase64 } from "../../src/shared/audio/wav"
import { requestTranscription } from "../../src/shared/protocol"
import { createTranscriptionService } from "../../src/shared/service"
import { DEFAULT_SETTINGS, PublicSettingsSchema, toPublicSettings } from "../../src/shared/settings"

const SECRET = "privacy-secret-token-9f8e7d6c"
const audioBase64 = uint8ToBase64(generateSilenceWav(300))

function serviceWithFetch(fetchImpl: typeof fetch, credential: string | undefined = SECRET) {
  return createTranscriptionService({
    getSettings: () => ({ ...DEFAULT_SETTINGS, serverUrl: "http://whisper.local:8080", model: "whisper-1" }),
    getCredential: () => credential,
    fetchImpl,
  })
}

function srcFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...srcFiles(full))
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full)
  }
  return out
}

const srcRoot = fileURLToPath(new URL("../../src", import.meta.url))

function source(relativePath: string): string {
  return readFileSync(path.join(srcRoot, relativePath), "utf8")
}

describe("credential confinement", () => {
  it("PublicSettingsSchema strips any token-like extra fields", () => {
    const decoded: any = Schema.decodeUnknownSync(PublicSettingsSchema)({
      ...toPublicSettings(DEFAULT_SETTINGS, { hasCredential: true, credentialPersisted: true }),
      token: SECRET,
      credential: SECRET,
      accessToken: SECRET,
    })
    expect(JSON.stringify(decoded)).not.toContain(SECRET)
    expect(Object.keys(decoded).sort()).toEqual(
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
  })

  it("protocol outcomes never contain the credential, even when the server echoes it", async () => {
    const responses: Array<() => Response> = [
      () => new Response(JSON.stringify({ text: "ok" }), { status: 200 }),
      () => new Response("unauthorized " + SECRET, { status: 401 }),
      () => new Response("forbidden " + SECRET, { status: 403 }),
      () => new Response("bad request " + SECRET, { status: 400 }),
      () => new Response("server error " + SECRET, { status: 500 }),
      () => new Response("<html>" + SECRET + "</html>", { status: 200 }),
    ]
    for (const makeResponse of responses) {
      const seenUrls: string[] = []
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        seenUrls.push(String(input))
        return makeResponse()
      }) as unknown as typeof fetch
      const outcome = await requestTranscription({
        settings: { ...DEFAULT_SETTINGS, serverUrl: "http://whisper.local:8080", model: "whisper-1", timeoutMs: 1000 },
        audio: generateSilenceWav(300),
        credential: SECRET,
        fetchImpl,
      })
      expect(JSON.stringify(outcome)).not.toContain(SECRET)
      expect(JSON.stringify(seenUrls)).not.toContain(SECRET)
      expect(seenUrls.every((url) => url.startsWith("http://whisper.local:8080/"))).toBe(true)
    }
  })

  it("transcription and connection-check results never contain the credential", async () => {
    const failureFetch = vi.fn(async () => new Response("upstream says " + SECRET, { status: 500 })) as unknown as typeof fetch
    const failing = serviceWithFetch(failureFetch)
    const failure = await failing.transcribe({ audioBase64, mime: "audio/wav" })
    expect(failure.ok).toBe(false)
    expect(JSON.stringify(failure)).not.toContain(SECRET)
    const probeFailure = await failing.checkConnection()
    expect(probeFailure.ok).toBe(false)
    expect(JSON.stringify(probeFailure)).not.toContain(SECRET)

    const okFetch = vi.fn(async () => new Response(JSON.stringify({ text: "hello" }), { status: 200 })) as unknown as typeof fetch
    const success = await serviceWithFetch(okFetch).transcribe({ audioBase64, mime: "audio/wav" })
    expect(success).toEqual({ ok: true, text: "hello" })
    expect(JSON.stringify(success)).not.toContain(SECRET)
    const probeSuccess = await serviceWithFetch(okFetch).checkConnection()
    expect(probeSuccess.ok).toBe(true)
    expect(JSON.stringify(probeSuccess)).not.toContain(SECRET)
  })

  it("only contacts the configured endpoint, with redirects disabled", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ text: "ok" }), { status: 200 })) as unknown as typeof fetch
    const svc = serviceWithFetch(fetchImpl)
    await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = (fetchImpl as any).mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://whisper.local:8080/v1/audio/transcriptions")
    expect(init.redirect).toBe("error")
    expect((fetchImpl as any).mock.calls[0]).toHaveLength(2)
  })
})

describe("static privacy guarantees", () => {
  const files = srcFiles(srcRoot)
  const entries = files.map((file) => ({
    name: path.relative(srcRoot, file).replace(/\\/g, "/"),
    text: readFileSync(file, "utf8"),
  }))

  it("no source file persists audio or transcripts to disk", () => {
    for (const { name, text } of entries) {
      expect(text, `${name} must not import fs`).not.toMatch(/from\s+["'](?:node:)?fs(?:\/promises)?["']/)
      expect(text, `${name} must not write files`).not.toMatch(/\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream)\b/)
      expect(text, `${name} must not use browser storage`).not.toMatch(/\b(localStorage|sessionStorage|indexedDB)\b/)
    }
  })

  it("no source file logs audio, transcripts, or tokens", () => {
    for (const { name, text } of entries) {
      expect(text, `${name} must not use console logging`).not.toMatch(/\bconsole\.(log|error|warn|info|debug)\b/)
      expect(text, `${name} must not write desktop logs`).not.toMatch(/ctx\.log\.write/)
    }
  })

  it("only the protocol module issues network requests", () => {
    const withFetch = entries.filter(({ text }) => /\b(?:doFetch|fetch)\(/.test(text)).map(({ name }) => name)
    expect(withFetch).toEqual(["shared/protocol.ts"])
  })

  it("the credential never reaches window code", () => {
    for (const name of ["gui/window.tsx", "gui/settings-page.tsx", "gui/pill.ts", "gui/state.ts", "gui/hotkey.ts", "gui/recorder.ts"]) {
      const text = source(name)
      expect(text, `${name} must not access safeStorage`).not.toContain("safeStorage")
      expect(text, `${name} must not access the credential vault`).not.toContain("getToken")
      expect(text, `${name} must not touch the credential store`).not.toContain("credentialStore")
    }
  })

  it("the main process only exposes the credential snapshot through the service, never in public state", () => {
    const main = source("gui/main.ts")
    expect(main).toContain("credentialVault.getToken()")
    expect(main).toContain("toPublicSettings(currentSettings(), credentialVault.snapshot())")
    expect(main).not.toMatch(/toPublicSettings\([^)]*getToken/)
  })
})
