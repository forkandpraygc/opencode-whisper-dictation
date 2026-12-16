import { base64ToUint8, uint8ToBase64 } from "../shared/audio/wav"
import type { CredentialSnapshot } from "../shared/settings"

export const MAX_CREDENTIAL_LENGTH = 8192

export interface StoredCredential {
  ciphertextBase64: string
}

export interface CredentialStorageLike {
  read(): StoredCredential | null | undefined
  write(value: StoredCredential): void
  clear(): void
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Uint8Array
  decryptString(encrypted: Uint8Array): string
}

export interface CredentialVaultDeps {
  safeStorage: SafeStorageLike
  storage: CredentialStorageLike
}

export interface CredentialVault {
  set(token: unknown): CredentialSnapshot
  clear(): CredentialSnapshot
  getToken(): string | undefined
  snapshot(): CredentialSnapshot
}

export function createCredentialVault(deps: CredentialVaultDeps): CredentialVault {
  let memoryToken: string | undefined
  let persisted = false

  const encryptionAvailable = () => {
    try {
      return deps.safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  }

  const loadPersisted = () => {
    const stored = deps.storage.read()
    if (!stored || !stored.ciphertextBase64) {
      if (stored) deps.storage.clear()
      return
    }
    if (!encryptionAvailable()) {
      deps.storage.clear()
      return
    }
    try {
      memoryToken = deps.safeStorage.decryptString(base64ToUint8(stored.ciphertextBase64))
      persisted = true
    } catch {
      memoryToken = undefined
      persisted = false
      deps.storage.clear()
    }
  }

  loadPersisted()

  function snapshot(): CredentialSnapshot {
    const hasCredential = memoryToken !== undefined
    return { hasCredential, credentialPersisted: hasCredential && persisted }
  }

  function set(token: unknown): CredentialSnapshot {
    if (typeof token !== "string") {
      throw new Error("Access token must be a string.")
    }
    const trimmed = token.trim()
    if (!trimmed) {
      throw new Error("Access token must not be empty.")
    }
    if (trimmed.length > MAX_CREDENTIAL_LENGTH) {
      throw new Error(`Access token must be at most ${MAX_CREDENTIAL_LENGTH} characters.`)
    }

    if (encryptionAvailable()) {
      const encrypted = deps.safeStorage.encryptString(trimmed)
      deps.storage.write({ ciphertextBase64: uint8ToBase64(encrypted) })
      memoryToken = trimmed
      persisted = true
    } else {
      deps.storage.clear()
      memoryToken = trimmed
      persisted = false
    }
    return snapshot()
  }

  function clear(): CredentialSnapshot {
    memoryToken = undefined
    persisted = false
    deps.storage.clear()
    return snapshot()
  }

  function getToken(): string | undefined {
    return memoryToken
  }

  return { set, clear, getToken, snapshot }
}
