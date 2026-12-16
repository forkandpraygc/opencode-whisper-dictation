import { describe, expect, it, vi } from "vitest"
import {
  buildTranscriptionForm,
  requestTranscription,
  resolveEndpoint,
  type ProtocolSettings,
} from "../../src/shared/protocol"

const baseSettings: ProtocolSettings = {
  serverUrl: "http://whisper.local:8080",
  protocol: "openai",
  model: "whisper-1",
  language: "",
  timeoutMs: 1000,
}

const audio = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])

function mockFetch(response: Response | ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>)): any {
  if (typeof response === "function") return vi.fn(response)
  return vi.fn(async () => response)
}

describe("resolveEndpoint", () => {
  it("builds the OpenAI-compatible endpoint from a base URL", () => {
    expect(resolveEndpoint("http://whisper.local:8080", "openai")).toBe(
      "http://whisper.local:8080/v1/audio/transcriptions",
    )
  })

  it("keeps a path prefix and appends the endpoint", () => {
    expect(resolveEndpoint("https://example.com/whisper", "openai")).toBe(
      "https://example.com/whisper/v1/audio/transcriptions",
    )
    expect(resolveEndpoint("https://example.com/whisper", "inference")).toBe(
      "https://example.com/whisper/inference",
    )
  })

  it("builds the native endpoint from a base URL", () => {
    expect(resolveEndpoint("http://whisper.local:8080/", "inference")).toBe(
      "http://whisper.local:8080/inference",
    )
  })

  it("uses a full endpoint URL verbatim", () => {
    expect(resolveEndpoint("http://host:9000/v1/audio/transcriptions", "openai")).toBe(
      "http://host:9000/v1/audio/transcriptions",
    )
    expect(resolveEndpoint("http://host:9000/inference", "inference")).toBe("http://host:9000/inference")
    expect(resolveEndpoint("http://host:9000/proxy/inference", "openai")).toBe(
      "http://host:9000/proxy/inference",
    )
  })

  it("rejects invalid or non-HTTP URLs", () => {
    expect(() => resolveEndpoint("", "openai")).toThrow()
    expect(() => resolveEndpoint("not a url", "openai")).toThrow()
    expect(() => resolveEndpoint("ftp://host", "openai")).toThrow()
  })
})

describe("buildTranscriptionForm", () => {
  it("builds an OpenAI-compatible multipart form", async () => {
    const form = buildTranscriptionForm({ ...baseSettings, language: "ru" }, audio, "ru")
    const file = form.get("file") as File
    expect(file).toBeInstanceOf(Blob)
    expect(file.name).toBe("audio.wav")
    expect(file.type).toBe("audio/wav")
    expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual(Array.from(audio))
    expect(form.get("model")).toBe("whisper-1")
    expect(form.get("response_format")).toBe("json")
    expect(form.get("language")).toBe("ru")
  })

  it("omits language when auto-detecting", () => {
    const form = buildTranscriptionForm({ ...baseSettings, language: "" }, audio, "")
    expect(form.get("language")).toBeNull()
    expect(form.get("response_format")).toBe("json")
  })

  it("lets an explicit language override the saved language", () => {
    const form = buildTranscriptionForm({ ...baseSettings, language: "ru" }, audio, "en")
    expect(form.get("language")).toBe("en")
  })

  it("builds a native form without a model field", () => {
    const form = buildTranscriptionForm({ ...baseSettings, protocol: "inference", language: "de" }, audio, "de")
    expect(form.get("model")).toBeNull()
    expect(form.get("response_format")).toBe("json")
    expect(form.get("language")).toBe("de")
    expect(form.get("file")).toBeInstanceOf(Blob)
  })
})

describe("requestTranscription", () => {
  it("sends a POST to the configured endpoint and returns trimmed text", async () => {
    const fetchImpl = mockFetch(new Response(JSON.stringify({ text: "  hello world  " }), { status: 200 }))
    const outcome = await requestTranscription({ settings: baseSettings, audio, fetchImpl })
    expect(outcome).toEqual({ ok: true, text: "hello world", status: 200 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://whisper.local:8080/v1/audio/transcriptions")
    expect(init.method).toBe("POST")
    expect(init.redirect).toBe("error")
    expect(init.signal).toBeInstanceOf(AbortSignal)
    const headers = new Headers(init.headers)
    expect(headers.get("authorization")).toBeNull()
    expect(init.body).toBeInstanceOf(FormData)
  })

  it("accepts an empty transcript as success", async () => {
    const fetchImpl = mockFetch(new Response(JSON.stringify({ text: "   " }), { status: 200 }))
    const outcome = await requestTranscription({ settings: baseSettings, audio, fetchImpl })
    expect(outcome).toEqual({ ok: true, text: "", status: 200 })
  })

  it("adds a bearer header only when a credential exists", async () => {
    const fetchImpl = mockFetch(new Response(JSON.stringify({ text: "ok" }), { status: 200 }))
    await requestTranscription({ settings: baseSettings, audio, credential: "secret-token", fetchImpl })
    const init = fetchImpl.mock.calls[0]![1] as RequestInit
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer secret-token")

    const noAuth = mockFetch(new Response(JSON.stringify({ text: "ok" }), { status: 200 }))
    await requestTranscription({ settings: baseSettings, audio, fetchImpl: noAuth })
    expect(new Headers((noAuth.mock.calls[0]![1] as RequestInit).headers).get("authorization")).toBeNull()
  })

  it("uses the effective language override", async () => {
    const fetchImpl = mockFetch(new Response(JSON.stringify({ text: "ok" }), { status: 200 }))
    await requestTranscription({
      settings: { ...baseSettings, language: "ru" },
      audio,
      language: "en",
      fetchImpl,
    })
    const form = (fetchImpl.mock.calls[0]![1] as RequestInit).body as FormData
    expect(form.get("language")).toBe("en")
  })

  it("maps 401 and 403 to auth with status", async () => {
    for (const status of [401, 403]) {
      const fetchImpl = mockFetch(new Response("nope", { status }))
      const outcome = await requestTranscription({ settings: baseSettings, audio, credential: "secret", fetchImpl })
      expect(outcome).toMatchObject({ ok: false, code: "auth", status })
    }
  })

  it("maps 404 to server_error with a configuration hint", async () => {
    const fetchImpl = mockFetch(new Response("not found", { status: 404 }))
    const outcome = await requestTranscription({ settings: baseSettings, audio, fetchImpl })
    expect(outcome).toMatchObject({ ok: false, code: "server_error", status: 404 })
    if (!outcome.ok) expect(outcome.message.toLowerCase()).toContain("endpoint")
  })

  it("maps other non-2xx responses to server_error, truncates and redacts the body", async () => {
    const echo = `internal failure token=SUPER-SECRET ${"x".repeat(500)}`
    const fetchImpl = mockFetch(new Response(echo, { status: 500 }))
    const outcome = await requestTranscription({
      settings: baseSettings,
      audio,
      credential: "SUPER-SECRET",
      fetchImpl,
    })
    expect(outcome).toMatchObject({ ok: false, code: "server_error", status: 500 })
    if (!outcome.ok) {
      expect(outcome.message).not.toContain("SUPER-SECRET")
      expect(outcome.message.length).toBeLessThanOrEqual(400)
      expect(outcome.message).toContain("500")
    }
  })

  it("strips control characters from error excerpts", async () => {
    const fetchImpl = mockFetch(new Response("bad\u0000\u0007\u001b[31mthing", { status: 400 }))
    const outcome = await requestTranscription({ settings: baseSettings, audio, fetchImpl })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(/[\u0000-\u0008\u000b-\u001f]/.test(outcome.message)).toBe(false)
    }
  })

  it("maps malformed success bodies to bad_response", async () => {
    for (const body of ["<html>ok</html>", "[]", "{}", JSON.stringify({ text: 42 }), JSON.stringify({ text: null })]) {
      const fetchImpl = mockFetch(new Response(body, { status: 200 }))
      const outcome = await requestTranscription({ settings: baseSettings, audio, fetchImpl })
      expect(outcome).toMatchObject({ ok: false, code: "bad_response", status: 200 })
    }
  })

  it("maps network failures to unreachable without retrying", async () => {
    const fetchImpl = mockFetch(async () => {
      throw new TypeError("fetch failed")
    })
    const outcome = await requestTranscription({ settings: baseSettings, audio, fetchImpl })
    expect(outcome).toMatchObject({ ok: false, code: "unreachable" })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("maps redirects (fetch redirect:error rejection) to a failure without following", async () => {
    const fetchImpl = mockFetch(async (_url, init) => {
      expect((init as RequestInit).redirect).toBe("error")
      throw new TypeError("redirect")
    })
    const outcome = await requestTranscription({ settings: baseSettings, audio, fetchImpl })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(["unreachable", "server_error"]).toContain(outcome.code)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("aborts after the configured timeout and reports timeout", async () => {
    const fetchImpl = mockFetch((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))
      })
    })
    const started = Date.now()
    const outcome = await requestTranscription({
      settings: { ...baseSettings, timeoutMs: 25 },
      audio,
      fetchImpl,
    })
    expect(outcome).toMatchObject({ ok: false, code: "timeout" })
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it("reports aborted when the caller cancels", async () => {
    const controller = new AbortController()
    const fetchImpl = mockFetch((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))
      })
    })
    const pending = requestTranscription({
      settings: { ...baseSettings, timeoutMs: 5000 },
      audio,
      signal: controller.signal,
      fetchImpl,
    })
    setTimeout(() => controller.abort(), 10)
    const outcome = await pending
    expect(outcome).toMatchObject({ ok: false, code: "aborted" })
  })

  it("immediately reports aborted for an already-aborted signal", async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = mockFetch(new Response(JSON.stringify({ text: "should not be called" }), { status: 200 }))
    const outcome = await requestTranscription({
      settings: baseSettings,
      audio,
      signal: controller.signal,
      fetchImpl,
    })
    expect(outcome).toMatchObject({ ok: false, code: "aborted" })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("uses the inference endpoint and fields", async () => {
    const fetchImpl = mockFetch(new Response(JSON.stringify({ text: "cpp" }), { status: 200 }))
    const outcome = await requestTranscription({
      settings: { ...baseSettings, protocol: "inference", language: "ru" },
      audio,
      fetchImpl,
    })
    expect(outcome).toMatchObject({ ok: true, text: "cpp" })
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://whisper.local:8080/inference")
    const form = init.body as FormData
    expect(form.get("model")).toBeNull()
    expect(form.get("response_format")).toBe("json")
    expect(form.get("language")).toBe("ru")
  })
})
