import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { en } from "../../src/gui/i18n/en"
import { ru } from "../../src/gui/i18n/ru"
import { CONNECTION_MESSAGE_KEYS, credentialStatusKeys } from "../../src/gui/settings-draft"
import { ERROR_MESSAGE_KEYS } from "../../src/shared/errors"
import { VALIDATION_MESSAGE_KEYS } from "../../src/shared/settings"

const srcRoot = fileURLToPath(new URL("../../src", import.meta.url))

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry) ? [full] : []
  })
}

function literalKeysUsedInCode(): string[] {
  const keys = new Set<string>()
  const pattern = /ctx\.t\(\s*"([^"]+)"/g
  for (const file of sourceFiles(srcRoot)) {
    const text = readFileSync(file, "utf8")
    for (const match of text.matchAll(pattern)) keys.add(match[1]!)
  }
  return [...keys]
}

describe("i18n catalogs", () => {
  it("defines every literal ctx.t key used in the source", () => {
    const missing = literalKeysUsedInCode().filter((key) => !(key in en) || !(key in ru))
    expect(missing).toEqual([])
  })

  it("defines every key produced by the error, validation, connection and credential maps", () => {
    const produced = [
      ...Object.values(ERROR_MESSAGE_KEYS).flatMap((key) => [key, `${key}.description`]),
      ...Object.values(VALIDATION_MESSAGE_KEYS),
      ...Object.values(CONNECTION_MESSAGE_KEYS),
      ...credentialStatusKeys,
    ]
    const missing = produced.filter((key) => !(key in en) || !(key in ru))
    expect(missing).toEqual([])
  })

  it("English and Russian define exactly the same keys", () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort())
  })

  it("has no empty translations", () => {
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim().length, `en.${key}`).toBeGreaterThan(0)
    }
    for (const [key, value] of Object.entries(ru)) {
      expect(value.trim().length, `ru.${key}`).toBeGreaterThan(0)
    }
  })

  it("keeps placeholder names aligned between locales", () => {
    const placeholders = (text: string) => (text.match(/\{\{[a-zA-Z]+\}\}/g) ?? []).sort()
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      expect(placeholders(ru[key]), key).toEqual(placeholders(en[key]))
    }
  })

  it("defines title and description keys for every error code", () => {
    for (const key of Object.values(ERROR_MESSAGE_KEYS)) {
      expect(en).toHaveProperty(key)
      expect(en).toHaveProperty(`${key}.description`)
      expect(ru).toHaveProperty(key)
      expect(ru).toHaveProperty(`${key}.description`)
    }
  })
})
