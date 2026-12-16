import { Ipc } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { CONNECTION_CHECK_CODES, TRANSCRIPTION_ERROR_CODES } from "./errors"
import { LanguageSchema, PublicSettingsSchema, SettingsSchema } from "./settings"

export type { PublicSettings, Settings, Protocol, Language } from "./settings"

export const TranscribeInputSchema = Schema.Struct({
  audioBase64: Schema.String,
  mime: Schema.Literal("audio/wav"),
  language: Schema.optional(LanguageSchema),
})

export const TranscribeResultSchema = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    text: Schema.String,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    code: Schema.Literals(TRANSCRIPTION_ERROR_CODES),
    message: Schema.String,
    status: Schema.optional(Schema.Number),
  }),
])

export const ConnectionCheckResultSchema = Schema.Struct({
  ok: Schema.Boolean,
  code: Schema.Literals(CONNECTION_CHECK_CODES),
  status: Schema.optional(Schema.Number),
  latencyMs: Schema.optional(Schema.Number),
  message: Schema.String,
})

export type TranscribeInput = typeof TranscribeInputSchema.Type
export type TranscribeResult = typeof TranscribeResultSchema.Type
export type ConnectionCheckResult = typeof ConnectionCheckResultSchema.Type

export const VoiceBridge = Ipc.define({
  id: "opencode-whisper-dictation.voice",
  state: PublicSettingsSchema,
  methods: {
    updateSettings: {
      input: SettingsSchema,
      output: PublicSettingsSchema,
    },
    setCredential: {
      input: Schema.String,
      output: PublicSettingsSchema,
    },
    clearCredential: {
      output: PublicSettingsSchema,
    },
    checkConnection: {
      output: ConnectionCheckResultSchema,
    },
    transcribe: {
      input: TranscribeInputSchema,
      output: TranscribeResultSchema,
    },
  },
  events: {},
})
