import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { generateSilenceWav, uint8ToBase64 } from "../../src/shared/audio/wav"
import { createTranscriptionService } from "../../src/shared/service"
import { DEFAULT_SETTINGS, type Settings } from "../../src/shared/settings"

interface SeenRequest {
  method: string
  url: string
  authorization: string | undefined
  body: string
}

let server: Server
let baseUrl: string
let seen: SeenRequest[] = []

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk) => chunks.push(chunk as Buffer))
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(JSON.stringify(body))
}

function handle(req: IncomingMessage, res: ServerResponse, body: Buffer) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1")
  const auth = req.headers.authorization

  if (url.pathname === "/v1/audio/transcriptions") {
    if (auth !== undefined && auth !== "Bearer good-token") {
      res.writeHead(401, { "content-type": "text/plain" })
      res.end("unauthorized")
      return
    }
    json(res, 200, { text: "  openai transcript  " })
    return
  }

  if (url.pathname === "/inference") {
    json(res, 200, { text: "whisper cpp transcript" })
    return
  }

  if (url.pathname === "/auth/inference") {
    if (auth !== "Bearer good-token") {
      res.writeHead(401, { "content-type": "text/plain" })
      res.end("missing or invalid token")
      return
    }
    json(res, 200, { text: "authorized" })
    return
  }

  if (url.pathname === "/forbidden/inference") {
    res.writeHead(403, { "content-type": "text/plain" })
    res.end("forbidden")
    return
  }

  if (url.pathname === "/slow/inference") {
    const timer = setTimeout(() => json(res, 200, { text: "late" }), 1500)
    res.on("close", () => clearTimeout(timer))
    return
  }

  if (url.pathname === "/bad/inference") {
    res.writeHead(200, { "content-type": "text/html" })
    res.end("<html><body>not json</body></html>")
    return
  }

  if (url.pathname === "/err/inference") {
    res.writeHead(500, { "content-type": "text/plain" })
    res.end(`upstream exploded token=${auth?.replace("Bearer ", "") ?? ""} ${"x".repeat(400)}`)
    return
  }

  if (url.pathname === "/redirect/inference") {
    res.writeHead(302, { location: "/inference" })
    res.end()
    return
  }

  res.writeHead(404, { "content-type": "text/plain" })
  res.end("not found: " + url.pathname)
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void readBody(req).then((body) => {
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        authorization: req.headers.authorization,
        body: body.toString("utf8"),
      })
      handle(req, res, body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  server.closeAllConnections?.()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  seen = []
})

const audioBase64 = uint8ToBase64(generateSilenceWav(300))

function settings(overrides: Partial<Settings> = {}): Settings {
  return {
    ...DEFAULT_SETTINGS,
    serverUrl: baseUrl,
    protocol: "openai",
    model: "whisper-1",
    language: "",
    timeoutMs: 3000,
    ...overrides,
  }
}

function service(opts: { settings?: Settings; credential?: string } = {}) {
  let current = opts.settings ?? settings()
  let credential = opts.credential
  const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const svc = createTranscriptionService({
    getSettings: () => current,
    getCredential: () => credential,
    fetchImpl,
  })
  return {
    svc,
    fetchImpl,
    setSettings(next: Settings) {
      current = next
    },
    setCredential(next: string | undefined) {
      credential = next
    },
  }
}

describe("transcribe (integration)", () => {
  it("transcribes through the OpenAI-compatible route", async () => {
    const { svc } = service()
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toEqual({ ok: true, text: "openai transcript" })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.method).toBe("POST")
    expect(seen[0]!.url).toBe("/v1/audio/transcriptions")
    expect(seen[0]!.authorization).toBeUndefined()
    expect(seen[0]!.body).toContain('name="file"')
    expect(seen[0]!.body).toContain('filename="audio.wav"')
    expect(seen[0]!.body).toContain("RIFF")
    expect(seen[0]!.body).toContain('name="model"')
    expect(seen[0]!.body).toContain("whisper-1")
    expect(seen[0]!.body).toContain('name="response_format"')
    expect(seen[0]!.body).not.toContain('name="language"')
  })

  it("transcribes through the native route with language and no model", async () => {
    const { svc } = service({ settings: settings({ protocol: "inference", language: "ru" }) })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toEqual({ ok: true, text: "whisper cpp transcript" })
    expect(seen[0]!.url).toBe("/inference")
    expect(seen[0]!.body).not.toContain('name="model"')
    expect(seen[0]!.body).toContain('name="language"')
    expect(seen[0]!.body).toContain("ru")
  })

  it("sends and validates a bearer credential", async () => {
    const good = service({ settings: settings({ serverUrl: `${baseUrl}/auth`, protocol: "inference" }), credential: "good-token" })
    await expect(good.svc.transcribe({ audioBase64, mime: "audio/wav" })).resolves.toEqual({
      ok: true,
      text: "authorized",
    })
    expect(seen[0]!.authorization).toBe("Bearer good-token")

    const bad = service({ settings: settings({ serverUrl: `${baseUrl}/auth`, protocol: "inference" }), credential: "wrong-token" })
    const result = await bad.svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toMatchObject({ ok: false, code: "auth", status: 401 })
  })

  it("maps 403 to auth", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/forbidden`, protocol: "inference" }) })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toMatchObject({ ok: false, code: "auth", status: 403 })
  })

  it("maps 404 to server_error with the endpoint hint", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/nope` }) })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toMatchObject({ ok: false, code: "server_error", status: 404 })
    if (!result.ok) expect(result.message.toLowerCase()).toContain("endpoint")
  })

  it("maps malformed 200 bodies to bad_response", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/bad`, protocol: "inference" }) })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toMatchObject({ ok: false, code: "bad_response", status: 200 })
  })

  it("maps server errors without leaking the credential", async () => {
    const { svc } = service({
      settings: settings({ serverUrl: `${baseUrl}/err`, protocol: "inference" }),
      credential: "good-token",
    })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toMatchObject({ ok: false, code: "server_error", status: 500 })
    if (!result.ok) {
      expect(result.message).not.toContain("good-token")
      expect(result.message.length).toBeLessThan(500)
    }
  })

  it("times out slow servers", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/slow`, protocol: "inference", timeoutMs: 1000 }) })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toMatchObject({ ok: false, code: "timeout" })
  })

  it("aborts on caller cancellation", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/slow`, protocol: "inference", timeoutMs: 5000 }) })
    const controller = new AbortController()
    const pending = svc.transcribe({ audioBase64, mime: "audio/wav" }, { signal: controller.signal })
    setTimeout(() => controller.abort(), 10)
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" })
  })

  it("does not follow redirects", async () => {
    const { svc, fetchImpl } = service({ settings: settings({ serverUrl: `${baseUrl}/redirect`, protocol: "inference" }) })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(["unreachable", "server_error"]).toContain(result.code)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(seen.filter((r) => r.url === "/inference")).toHaveLength(0)
  })

  it("rejects invalid audio payloads without calling the network", async () => {
    const { svc, fetchImpl } = service()
    await expect(svc.transcribe({ audioBase64: "not base64!!!", mime: "audio/wav" })).resolves.toMatchObject({
      ok: false,
      code: "invalid_input",
    })
    await expect(svc.transcribe({ audioBase64: "AAAA", mime: "audio/wav" })).resolves.toMatchObject({
      ok: false,
      code: "invalid_input",
    })
    await expect(svc.transcribe({ audioBase64, mime: "audio/ogg" as any })).resolves.toMatchObject({
      ok: false,
      code: "invalid_input",
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(seen).toHaveLength(0)
  })

  it("reports invalid_config before any network call", async () => {
    const { svc, fetchImpl } = service({ settings: settings({ serverUrl: "" }) })
    const result = await svc.transcribe({ audioBase64, mime: "audio/wav" })
    expect(result).toMatchObject({ ok: false, code: "invalid_config" })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("honors an explicit language override for one request", async () => {
    const { svc } = service({ settings: settings({ language: "ru" }) })
    await svc.transcribe({ audioBase64, mime: "audio/wav", language: "en" })
    expect(seen[0]!.body).toContain('name="language"')
    expect(seen[0]!.body).toContain("\r\n\r\nen\r\n")
  })
})

describe("checkConnection (integration)", () => {
  it("probes the saved server with silent audio and no language field", async () => {
    const { svc } = service({ settings: settings({ protocol: "openai" }) })
    const result = await svc.checkConnection()
    expect(result.ok).toBe(true)
    expect(result.code).toBe("reachable")
    expect(result.status).toBe(200)
    expect(typeof result.latencyMs).toBe("number")
    expect(result.latencyMs!).toBeGreaterThanOrEqual(0)
    expect(typeof result.message).toBe("string")
    expect(seen).toHaveLength(1)
    expect(seen[0]!.body).toContain('filename="audio.wav"')
    expect(seen[0]!.body).not.toContain('name="language"')
  })

  it("omits language even when a default language is saved", async () => {
    const { svc } = service({ settings: settings({ language: "ru" }) })
    await svc.checkConnection()
    expect(seen[0]!.body).not.toContain('name="language"')
  })

  it("reports auth failures", async () => {
    const { svc } = service({
      settings: settings({ serverUrl: `${baseUrl}/auth`, protocol: "inference" }),
      credential: "wrong-token",
    })
    const result = await svc.checkConnection()
    expect(result.ok).toBe(false)
    expect(result.code).toBe("auth")
    expect(result.status).toBe(401)
    expect(typeof result.latencyMs).toBe("number")
  })

  it("reports server errors with status and latency", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/err`, protocol: "inference" }) })
    const result = await svc.checkConnection()
    expect(result.ok).toBe(false)
    expect(result.code).toBe("server_error")
    expect(result.status).toBe(500)
    expect(typeof result.latencyMs).toBe("number")
  })

  it("reports bad responses", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/bad`, protocol: "inference" }) })
    const result = await svc.checkConnection()
    expect(result.ok).toBe(false)
    expect(result.code).toBe("bad_response")
    expect(result.status).toBe(200)
  })

  it("reports timeouts", async () => {
    const { svc } = service({ settings: settings({ serverUrl: `${baseUrl}/slow`, protocol: "inference", timeoutMs: 1000 }) })
    const result = await svc.checkConnection()
    expect(result.ok).toBe(false)
    expect(result.code).toBe("timeout")
  })

  it("reports unreachable servers", async () => {
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve))
    const port = (closed.address() as AddressInfo).port
    await new Promise<void>((resolve) => closed.close(() => resolve()))

    const { svc } = service({ settings: settings({ serverUrl: `http://127.0.0.1:${port}`, timeoutMs: 1000 }) })
    const result = await svc.checkConnection()
    expect(result.ok).toBe(false)
    expect(result.code).toBe("unreachable")
  })

  it("reports invalid configuration without calling the network", async () => {
    const { svc, fetchImpl } = service({ settings: settings({ serverUrl: "" }) })
    const result = await svc.checkConnection()
    expect(result.ok).toBe(false)
    expect(result.code).toBe("invalid_config")
    expect(result.latencyMs).toBeUndefined()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
