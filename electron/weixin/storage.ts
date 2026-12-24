import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { safeStorage } from 'electron'
import type { Account } from './service'

export function encryptedAccount(file: string) {
  function check() {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw Error()
  }
  return {
    read(): Account | undefined {
      if (!existsSync(file)) return
      check()
      return JSON.parse(safeStorage.decryptString(readFileSync(file)))
    },
    save(data?: Account) {
      const temp = file + '.tmp'
      if (!data) {
        rmSync(file, { force: true })
        rmSync(temp, { force: true })
        return
      }
      check()
      writeFileSync(temp, safeStorage.encryptString(JSON.stringify(data)), { mode: 0o600 })
      renameSync(temp, file)
    },
  }
}
