import { describe, expect, it } from "vitest"
import {
  MAX_CREDENTIAL_LENGTH,
  createCredentialVault,
  type CredentialStorageLike,
  type SafeStorageLike,
  type StoredCredential,
} from "../../src/gui/credential"

function createFakeSafeStorage(available = true): SafeStorageLike {
  const prefix = new Uint8Array([9, 8, 7])
  const mask = 0x5a
  return {
    isEncryptionAvailable: () => available,
    encryptString(plain: string): Uint8Array {
      const body = new TextEncoder().encode(plain).map((byte) => byte ^ mask)
      const out = new Uint8Array(prefix.length + body.length)
      out.set(prefix)
      out.set(body, prefix.length)
      return out
    },
    decryptString(data: Uint8Array): string {
      if (data.length < prefix.length || data[0] !== 9) throw new Error("corrupt")
      const body = data.subarray(prefix.length).map((byte) => byte ^ mask)
      return new TextDecoder().decode(body)
    },
  }
}

function createFakeStorage(initial: StoredCredential | null = null) {
  let value: StoredCredential | null = initial
  const storage: CredentialStorageLike & { peek(): StoredCredential | null } = {
    read: () => value,
    write: (next) => {
      value = next
    },
    clear: () => {
      value = null
    },
    peek: () => value,
  }
  return storage
}

describe("createCredentialVault", () => {
  it("starts empty", () => {
    const vault = createCredentialVault({ safeStorage: createFakeSafeStorage(), storage: createFakeStorage() })
    expect(vault.snapshot()).toEqual({ hasCredential: false, credentialPersisted: false })
    expect(vault.getToken()).toBeUndefined()
  })

  it("encrypts and persists a trimmed token without exposing it in snapshots", () => {
    const storage = createFakeStorage()
    const vault = createCredentialVault({ safeStorage: createFakeSafeStorage(), storage })
    const snap = vault.set("  secret-token  ")
    expect(snap).toEqual({ hasCredential: true, credentialPersisted: true })
    expect(vault.getToken()).toBe("secret-token")
    const persisted = storage.peek()
    expect(persisted).not.toBeNull()
    expect(typeof persisted!.ciphertextBase64).toBe("string")
    expect(persisted!.ciphertextBase64).not.toContain("secret-token")
    expect(Buffer.from(persisted!.ciphertextBase64, "base64").toString("utf8")).not.toContain("secret-token")
    expect(JSON.stringify(snap)).not.toContain("secret-token")
    expect(Object.keys(snap).sort()).toEqual(["credentialPersisted", "hasCredential"])
  })

  it("decrypts a persisted token in a fresh vault", () => {
    const storage = createFakeStorage()
    const first = createCredentialVault({ safeStorage: createFakeSafeStorage(), storage })
    first.set("persisted-token")
    const second = createCredentialVault({ safeStorage: createFakeSafeStorage(), storage })
    expect(second.snapshot()).toEqual({ hasCredential: true, credentialPersisted: true })
    expect(second.getToken()).toBe("persisted-token")
  })

  it("falls back to memory only when encryption is unavailable and clears stale storage", () => {
    const staleStorage = createFakeStorage({ ciphertextBase64: "c3RhbGU=" })
    const vault = createCredentialVault({ safeStorage: createFakeSafeStorage(false), storage: staleStorage })
    expect(staleStorage.peek()).toBeNull()
    expect(vault.snapshot()).toEqual({ hasCredential: false, credentialPersisted: false })
    const snap = vault.set("memory-token")
    expect(snap).toEqual({ hasCredential: true, credentialPersisted: false })
    expect(staleStorage.peek()).toBeNull()
    expect(vault.getToken()).toBe("memory-token")
  })

  it("never writes plaintext when encryption is unavailable", () => {
    const storage = createFakeStorage()
    const vault = createCredentialVault({ safeStorage: createFakeSafeStorage(false), storage })
    vault.set("memory-token")
    expect(storage.peek()).toBeNull()
  })

  it("clears memory and persisted state idempotently", () => {
    const storage = createFakeStorage()
    const vault = createCredentialVault({ safeStorage: createFakeSafeStorage(), storage })
    vault.set("secret-token")
    expect(vault.clear()).toEqual({ hasCredential: false, credentialPersisted: false })
    expect(storage.peek()).toBeNull()
    expect(vault.getToken()).toBeUndefined()
    expect(vault.clear()).toEqual({ hasCredential: false, credentialPersisted: false })
  })

  it("handles corrupt stored ciphertext as no credential", () => {
    const storage = createFakeStorage({ ciphertextBase64: "AAAA" })
    const vault = createCredentialVault({ safeStorage: createFakeSafeStorage(), storage })
    expect(vault.snapshot()).toEqual({ hasCredential: false, credentialPersisted: false })
    expect(vault.getToken()).toBeUndefined()
    expect(storage.peek()).toBeNull()
  })

  it("rejects empty, non-string and oversized tokens without echoing them", () => {
    const vault = createCredentialVault({ safeStorage: createFakeSafeStorage(), storage: createFakeStorage() })
    expect(() => vault.set("   ")).toThrow()
    expect(() => vault.set("\n\t")).toThrow()
    expect(() => vault.set(42 as any)).toThrow()
    const oversized = "z".repeat(MAX_CREDENTIAL_LENGTH + 1)
    expect(() => vault.set(oversized)).toThrow()
    try {
      vault.set(oversized)
    } catch (error) {
      expect(String((error as Error).message)).not.toContain("zzzz")
    }
    expect(vault.set("z".repeat(MAX_CREDENTIAL_LENGTH))).toEqual({ hasCredential: true, credentialPersisted: true })
    expect(vault.snapshot()).toEqual({ hasCredential: true, credentialPersisted: true })
  })
})
