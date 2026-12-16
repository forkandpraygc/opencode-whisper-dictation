import type { Plugin } from "@opencode/plugin/gui"
import { safeStorage } from "electron"
import { Schema } from "effect"
import { VoiceBridge } from "../shared/contract"
import { createTranscriptionService } from "../shared/service"
import {
  DEFAULT_SETTINGS,
  SettingsSchema,
  applyOptionDefaults,
  toPublicSettings,
  validateSettings,
  type Settings,
} from "../shared/settings"
import { createCredentialVault } from "./credential"

const StoredCredentialSchema = Schema.Struct({
  ciphertextBase64: Schema.String,
})

export const main: Plugin.MainSetup = (ctx) => {
  const settingsStore = ctx.storage.store("settings", {
    schema: SettingsSchema,
    initial: DEFAULT_SETTINGS,
  })

  // First-run convenience: seed settings from the plugin entry's `options` when no server is configured yet.
  // Settings saved later from the Settings page are never overwritten by options.
  const storedValidation = validateSettings(settingsStore.value)
  if (!storedValidation.ok || !storedValidation.settings.serverUrl) {
    const seeded = applyOptionDefaults(storedValidation.ok ? storedValidation.settings : DEFAULT_SETTINGS, ctx.options)
    if (seeded) settingsStore.set(seeded)
  }

  const credentialStore = ctx.storage.store("credential", {
    schema: Schema.NullOr(StoredCredentialSchema),
    initial: null,
  })

  const credentialVault = createCredentialVault({
    safeStorage: {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encryptString: (plainText) => new Uint8Array(safeStorage.encryptString(plainText)),
      decryptString: (encrypted) => safeStorage.decryptString(Buffer.from(encrypted)),
    },
    storage: {
      read: () => credentialStore.value,
      write: (value) => credentialStore.set(value),
      clear: () => credentialStore.set(null),
    },
  })

  const currentSettings = (): Settings => {
    const validation = validateSettings(settingsStore.value)
    return validation.ok ? validation.settings : DEFAULT_SETTINGS
  }

  const publicSettings = () => toPublicSettings(currentSettings(), credentialVault.snapshot())

  const service = createTranscriptionService({
    getSettings: currentSettings,
    getCredential: () => credentialVault.getToken(),
  })

  let notifyChanged = () => {}

  const provider = ctx.provide(VoiceBridge, {
    state: () => publicSettings(),
    updateSettings: (input) => {
      const validation = validateSettings(input)
      if (!validation.ok) {
        throw new Error(validation.message)
      }
      settingsStore.set(validation.settings)
      notifyChanged()
      return publicSettings()
    },
    setCredential: (input) => {
      credentialVault.set(input)
      notifyChanged()
      return publicSettings()
    },
    clearCredential: () => {
      credentialVault.clear()
      notifyChanged()
      return publicSettings()
    },
    checkConnection: () => service.checkConnection(),
    transcribe: (input, caller) => service.transcribe(input, { signal: caller.signal }),
  })

  notifyChanged = () => provider.changed()
}
