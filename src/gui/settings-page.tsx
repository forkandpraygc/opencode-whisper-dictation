import { SettingsPage, type SetupContext } from "@opencode/plugin/gui"
import { createEffect, createSignal, Show } from "solid-js"
import { VoiceBridge, type ConnectionCheckResult } from "../shared/contract"
import {
  DEFAULT_PUBLIC_SETTINGS,
  LANGUAGE_CODES,
  type Language,
  type Protocol,
} from "../shared/settings"
import type { definition } from "./definition"
import {
  credentialStatusKey,
  describeConnectionResult,
  toSettingsDraft,
  validateSettingsDraft,
  type ConnectionResultView,
  type SettingsDraft,
  type SettingsDraftErrors,
} from "./settings-draft"

type Ctx = SetupContext<typeof definition>

const VALIDATION_KEY_PATTERN = /settings\.validation\.[A-Za-z]+/

function resolveValidationError(ctx: Ctx, error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  const match = message.match(VALIDATION_KEY_PATTERN)
  return match ? ctx.t(match[0]) : undefined
}

function SettingsView(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const ui = ctx.ui
  const client = ctx.main(VoiceBridge)

  const isDesktop = () => ctx.app.platform === "desktop"
  const snapshot = () => client.state() ?? DEFAULT_PUBLIC_SETTINGS

  const [draft, setDraft] = createSignal<SettingsDraft>(toSettingsDraft(snapshot()))
  const [errors, setErrors] = createSignal<SettingsDraftErrors>({})
  const [tokenInput, setTokenInput] = createSignal("")
  const [savingToken, setSavingToken] = createSignal(false)
  const [testing, setTesting] = createSignal(false)
  const [probeResult, setProbeResult] = createSignal<ConnectionResultView | undefined>(undefined)

  createEffect(() => {
    const current = snapshot()
    setDraft(toSettingsDraft(current))
  })

  function updateField<K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) {
    setDraft((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) => {
      if (!(key in previous)) return previous
      const next = { ...previous }
      delete next[key]
      return next
    })
  }

  async function saveSettings() {
    if (!isDesktop()) return
    const validation = validateSettingsDraft(draft())
    if (!validation.ok) {
      setErrors(validation.errors)
      ctx.toast.show({ title: ctx.t("settings.invalid"), variant: "error" })
      return
    }
    try {
      await client.updateSettings(validation.settings, { signal: ctx.signal })
      setErrors({})
      setProbeResult(undefined)
      ctx.toast.show({ title: ctx.t("settings.saved"), variant: "success" })
    } catch (error) {
      const description = resolveValidationError(ctx, error)
      ctx.toast.show({
        title: ctx.t("settings.saveFailed"),
        ...(description ? { description } : {}),
        variant: "error",
      })
    }
  }

  async function saveToken() {
    if (!isDesktop() || savingToken()) return
    const value = tokenInput().trim()
    if (!value) {
      ctx.toast.show({ title: ctx.t("settings.credential.empty"), variant: "error" })
      return
    }
    setSavingToken(true)
    try {
      await client.setCredential(value, { signal: ctx.signal })
      setTokenInput("")
      ctx.toast.show({ title: ctx.t("settings.credential.savedToast"), variant: "success" })
    } catch {
      ctx.toast.show({ title: ctx.t("settings.credential.failed"), variant: "error" })
    } finally {
      setSavingToken(false)
    }
  }

  async function clearToken() {
    if (!isDesktop()) return
    try {
      await client.clearCredential({ signal: ctx.signal })
      setTokenInput("")
      ctx.toast.show({ title: ctx.t("settings.credential.clearedToast"), variant: "success" })
    } catch {
      ctx.toast.show({ title: ctx.t("settings.credential.clearFailed"), variant: "error" })
    }
  }

  async function testConnection() {
    if (!isDesktop() || testing()) return
    setTesting(true)
    try {
      const result: ConnectionCheckResult = await client.checkConnection({ signal: ctx.signal })
      setProbeResult(describeConnectionResult(result))
    } catch {
      ctx.toast.show({ title: ctx.t("settings.connection.testFailed"), variant: "error" })
    } finally {
      setTesting(false)
    }
  }

  const protocolOptions: ReadonlyArray<{ value: Protocol; label: string }> = [
    { value: "openai", label: ctx.t("settings.protocol.openai") },
    { value: "inference", label: ctx.t("settings.protocol.inference") },
  ]

  const languageOptions: ReadonlyArray<{ value: Language; label: string }> = [
    { value: "", label: ctx.t("settings.language.auto") },
    ...LANGUAGE_CODES.map((code) => ({ value: code as Language, label: code.toUpperCase() })),
  ]

  const serverError = () => errors().serverUrl ?? errors().protocol
  const dictationError = () =>
    errors().model ?? errors().language ?? errors().timeoutMs ?? errors().maxDurationMs

  function connectionText(): string {
    const view = probeResult()
    if (!view) return ""
    const parts: string[] = []
    if (view.status !== undefined) parts.push(`HTTP ${view.status}`)
    if (view.latencyMs !== undefined) {
      parts.push(ctx.t("settings.connection.latency", { latency: Math.round(view.latencyMs) }))
    }
    const message = ctx.t(view.messageKey)
    return parts.length > 0 ? `${message} (${parts.join(" · ")})` : message
  }

  return (
    <ui.SettingsLayout title={ctx.t("settings.title")} description={ctx.t("settings.description")}>
      <Show when={!isDesktop()}>
        <ui.SettingsSection title={ctx.t("toast.desktopOnly")}>
          <ui.SettingsRow
            id="desktop-only"
            title={ctx.t("toast.desktopOnly")}
            description={ctx.t("toast.desktopOnly.description")}
          />
        </ui.SettingsSection>
      </Show>

      <ui.SettingsSection
        title={ctx.t("settings.section.server")}
        footer={
          <Show when={serverError()}>
            {(key) => (
              <span role="alert" style={{ color: "var(--color-danger, #c0392b)" }}>
                {ctx.t(key())}
              </span>
            )}
          </Show>
        }
      >
        <ui.SettingsRow
          id="serverUrl"
          title={ctx.t("settings.serverUrl")}
          description={ctx.t("settings.serverUrl.description")}
        >
          <ui.TextInput
            label={ctx.t("settings.serverUrl")}
            type="url"
            value={draft().serverUrl}
            onInput={(value) => updateField("serverUrl", value)}
            placeholder={ctx.t("settings.serverUrl.placeholder")}
            invalid={!!errors().serverUrl}
            disabled={!isDesktop()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="protocol"
          title={ctx.t("settings.protocol")}
          description={ctx.t("settings.protocol.description")}
        >
          <ui.Select
            label={ctx.t("settings.protocol")}
            options={protocolOptions}
            value={draft().protocol}
            onChange={(value) => updateField("protocol", value)}
            invalid={!!errors().protocol}
            disabled={!isDesktop()}
          />
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection
        title={ctx.t("settings.section.dictation")}
        footer={
          <Show when={dictationError()}>
            {(key) => (
              <span role="alert" style={{ color: "var(--color-danger, #c0392b)" }}>
                {ctx.t(key())}
              </span>
            )}
          </Show>
        }
      >
        <ui.SettingsRow
          id="model"
          title={ctx.t("settings.model")}
          description={ctx.t("settings.model.description")}
        >
          <ui.TextInput
            label={ctx.t("settings.model")}
            value={draft().model}
            onInput={(value) => updateField("model", value)}
            placeholder={ctx.t("settings.model.placeholder")}
            invalid={!!errors().model}
            disabled={!isDesktop()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="language"
          title={ctx.t("settings.language")}
          description={ctx.t("settings.language.description")}
        >
          <ui.Select
            label={ctx.t("settings.language")}
            options={languageOptions}
            value={draft().language}
            onChange={(value) => updateField("language", value as Language)}
            invalid={!!errors().language}
            disabled={!isDesktop()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="timeoutMs"
          title={ctx.t("settings.timeout")}
          description={ctx.t("settings.timeout.description")}
        >
          <ui.TextInput
            label={ctx.t("settings.timeout")}
            value={draft().timeoutMs}
            onInput={(value) => updateField("timeoutMs", value)}
            invalid={!!errors().timeoutMs}
            disabled={!isDesktop()}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="maxDurationMs"
          title={ctx.t("settings.maxDuration")}
          description={ctx.t("settings.maxDuration.description")}
        >
          <ui.TextInput
            label={ctx.t("settings.maxDuration")}
            value={draft().maxDurationMs}
            onInput={(value) => updateField("maxDurationMs", value)}
            invalid={!!errors().maxDurationMs}
            disabled={!isDesktop()}
          />
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection
        title={ctx.t("settings.section.credential")}
        footer={<span>{ctx.t(credentialStatusKey(snapshot()))}</span>}
      >
        <ui.SettingsRow
          id="credential"
          title={ctx.t("settings.credential")}
          description={ctx.t("settings.credential.description")}
        >
          <div style={{ display: "flex", "flex-wrap": "wrap", "align-items": "center", gap: "8px" }}>
            <ui.TextInput
              label={ctx.t("settings.credential")}
              type="password"
              value={tokenInput()}
              onInput={setTokenInput}
              placeholder={ctx.t("settings.credential.placeholder")}
              disabled={!isDesktop()}
            />
            <ui.Button
              variant="neutral"
              size="small"
              onClick={() => void saveToken()}
              disabled={!isDesktop() || !tokenInput().trim()}
              busy={savingToken()}
            >
              {ctx.t("settings.credential.save")}
            </ui.Button>
            <ui.Button
              variant="danger"
              size="small"
              onClick={() => void clearToken()}
              disabled={!isDesktop() || !snapshot().hasCredential}
            >
              {ctx.t("settings.credential.clear")}
            </ui.Button>
          </div>
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection
        title={ctx.t("settings.section.connection")}
        footer={
          <Show when={probeResult()}>
            {(view) => (
              <span role="status">
                {view().tone === "success" ? "✓ " : "✗ "}
                {connectionText()}
              </span>
            )}
          </Show>
        }
      >
        <ui.SettingsRow
          id="connection"
          title={ctx.t("settings.connection.test")}
          description={ctx.t("settings.connection.description")}
        >
          <ui.Button
            variant="neutral"
            onClick={() => void testConnection()}
            disabled={!isDesktop()}
            busy={testing()}
          >
            {ctx.t(testing() ? "settings.connection.testing" : "settings.connection.test")}
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>

      <div style={{ display: "flex", "justify-content": "flex-end" }}>
        <ui.Button variant="contrast" onClick={() => void saveSettings()} disabled={!isDesktop()}>
          {ctx.t("settings.save")}
        </ui.Button>
      </div>
    </ui.SettingsLayout>
  )
}

export function registerSettingsPage(ctx: Ctx): () => void {
  return ctx.add(SettingsPage, {
    id: "whisper-dictation",
    icon: ctx.icons.mic,
    get title() {
      return ctx.t("meta.title")
    },
    get entries() {
      return [
        {
          id: "whisper-dictation",
          title: ctx.t("meta.title"),
          description: ctx.t("settings.description"),
          keywords: "whisper dictation voice speech",
        },
        {
          id: "serverUrl",
          title: ctx.t("settings.serverUrl"),
          description: ctx.t("settings.entry.server"),
          keywords: "url protocol endpoint openai native inference",
        },
        {
          id: "model",
          title: ctx.t("settings.model"),
          description: ctx.t("settings.entry.model"),
          keywords: "language whisper",
        },
        {
          id: "timeoutMs",
          title: ctx.t("settings.timeout"),
          description: ctx.t("settings.entry.dictation"),
          keywords: "duration maximum recording timeout",
        },
        {
          id: "credential",
          title: ctx.t("settings.credential"),
          description: ctx.t("settings.entry.credential"),
          keywords: "token access key auth bearer",
        },
        {
          id: "connection",
          title: ctx.t("settings.entry.connection"),
          description: ctx.t("settings.connection.description"),
          keywords: "test health reachable",
        },
      ]
    },
    render: () => <SettingsView ctx={ctx} />,
  })
}
