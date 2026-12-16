# Whisper Voice Dictation for OpenCode Desktop

![opencode-whisper-dictation banner](assets/banner.png)

Dictate into the OpenCode prompt using a speech-to-text (Whisper-compatible) HTTP service that you run yourself.

- **Hold `Ctrl+Shift+Space`** (`Cmd+Shift+Space` on macOS) in the prompt, speak, release: the transcript is inserted at the cursor.
- Or click the **microphone button** next to the send button to start/stop recording. `Esc` cancels.

Русская версия: [README.ru.md](./README.ru.md).

## Requirements

- **OpenCode Desktop** 2.x with the V2 plugin API (the GUI plugin API is experimental; this package targets `@opencode/plugin` 2.5.1).
- A transcription endpoint that accepts an audio file over HTTP, either OpenAI-compatible (`POST /v1/audio/transcriptions`) or native (`POST /inference`), and returns JSON `{"text": "..."}`.
- Node.js 20+ or Bun 1.2+ only if you build the plugin from source.

Not supported: the terminal UI and the web client.

## Install

### Option A: from npm (after publication)

Add the package to the **global** config `~/.config/opencode/opencode.json` (Windows: `%USERPROFILE%\.config\opencode\opencode.json`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-whisper-dictation"]
}
```

Restart OpenCode Desktop or run `/reload`.

### Option B: from a local folder

```bash
git clone https://github.com/forkandpraygc/opencode-whisper-dictation.git
cd opencode-whisper-dictation
bun install        # or: npm install
bun run build      # produces dist/gui-experimental.cjs
```

Then point the global config at the **absolute path** of the folder:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["C:/path/to/opencode-whisper-dictation"]
}
```

On Windows use forward slashes or escaped backslashes (`C:\\path\\...`). While developing, run `bun run watch`; each rebuild reloads the plugin.

### Verify

1. Open **Settings → Extensions → Plugins** and check that the plugin is active.
2. Open a session. A microphone button appears next to the send button.
3. Open **Settings → Whisper Dictation**, enter the service URL and press **Test connection**. You should see *Server reachable*.

## Configuration

Settings are entered in **Settings → Whisper Dictation**. You can also pass first-run defaults in the plugin entry's `options`; they are used only while no service URL is saved:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-whisper-dictation",
      "options": {
        "serverUrl": "http://127.0.0.1:8080",
        "protocol": "openai",
        "model": "whisper-1",
        "maxDurationMs": 60000,
        "timeoutMs": 90000
      }
    }
  ]
}
```

| Setting | Default | Description |
|---|---|---|
| `serverUrl` | *(empty)* | Base URL, `http://` or `https://`. A full endpoint URL is also accepted. |
| `protocol` | `openai` | `openai` → `/v1/audio/transcriptions`; `inference` → `/inference`. |
| `model` | `whisper-1` | Sent with OpenAI-compatible requests; ignored by the native protocol. |
| `language` | auto | Spoken language (`ru`, `en`, …) or automatic detection. |
| `timeoutMs` | 30000 | Request timeout, 1–300 s. |
| `maxDurationMs` | 300000 | Recording stops automatically after this length, 1–300 s. |
| Access token | none | Optional bearer token, sent as `Authorization: Bearer …`. Stored encrypted with the OS keychain (Electron `safeStorage`) and never shown again. |

Shortcut: rebind *Voice dictation* under **Settings → Shortcuts** (section *prompt*).

## Troubleshooting

| Message | What to check |
|---|---|
| Whisper server not configured | Enter the service URL in settings. |
| Endpoint not found (404) | Protocol mismatch: `openai` expects `/v1/audio/transcriptions`, `inference` expects `/inference`. |
| Access token rejected (401/403) | Re-enter the token. |
| Cannot reach the server | The service is down, the address or port is wrong, or a firewall blocks it. Redirects are not followed; use the final URL. |
| Server did not respond in time | Increase `timeoutMs`. |
| No speech recognized | Nothing was inserted; speak louder or check the microphone. |
| Button missing | Open a session (not the home screen). Restart Desktop after installing. |

## Privacy

The plugin does not collect, store, or transmit any personal data or usage analytics.

- Audio is recorded only while you dictate. It is kept in memory and is not written to disk or to logs.
- Transcription requests are sent only to the address you configure in settings.
- The access token is kept encrypted in the OS keychain and is never shown in the interface.

## Development

```bash
bun install
bun run typecheck
bun run test
bun run build
```

Translations live in `src/gui/i18n/` (`en.ts` is the source; add a locale file with the same keys and register it in `src/gui/definition.ts`). The test suite fails if a key used in the code is missing from a locale.

## License

MIT. See [LICENSE](./LICENSE).
