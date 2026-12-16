export const TRANSCRIPTION_ERROR_CODES = [
  "invalid_config",
  "invalid_input",
  "unreachable",
  "timeout",
  "auth",
  "server_error",
  "bad_response",
  "aborted",
] as const

export type TranscriptionErrorCode = (typeof TRANSCRIPTION_ERROR_CODES)[number]

export const CONNECTION_CHECK_CODES = [
  "reachable",
  "auth",
  "unreachable",
  "timeout",
  "server_error",
  "bad_response",
  "invalid_config",
] as const

export type ConnectionCheckCode = (typeof CONNECTION_CHECK_CODES)[number]

export const ERROR_MESSAGE_KEYS: Record<TranscriptionErrorCode, string> = {
  invalid_config: "error.invalid_config",
  invalid_input: "error.invalid_input",
  unreachable: "error.unreachable",
  timeout: "error.timeout",
  auth: "error.auth",
  server_error: "error.server_error",
  bad_response: "error.bad_response",
  aborted: "error.aborted",
}
