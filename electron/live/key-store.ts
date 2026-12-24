import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { LiveKeyStatus } from '../../src/live/contract'

type Vault = Pick<Electron.SafeStorage, 'encryptString' | 'decryptString' | 'isEncryptionAvailable' | 'getSelectedStorageBackend'>

export function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[a-zA-Z0-9._~-]{16,512}$/.test(key)
}

// 文件很小，主进程串行替换。普通状态查询不解锁钥匙串，只有主动通话时读取明文。
export class LiveKeyStore {
  constructor(private file: string, private vault: Vault, private platform = process.platform) {}

  status(): LiveKeyStatus {
    return { configured: existsSync(this.file) }
  }

  private secure() {
    return this.vault.isEncryptionAvailable() &&
      (this.platform !== 'linux' || !['basic_text', 'unknown'].includes(this.vault.getSelectedStorageBackend()))
  }

  read(): string | undefined {
    if (!this.status().configured) return
    if (!this.secure()) throw new Error('storage')
    const key = this.vault.decryptString(readFileSync(this.file))
    if (!validKey(key)) throw new Error('storage')
    return key
  }

  update(input: unknown): LiveKeyStatus {
    const tmp = this.file + '.' + randomUUID()
    try {
      if (input === null) {
        if (this.status().configured) unlinkSync(this.file)
      } else {
        const key = typeof input === 'string' ? input.trim() : ''
        if (!validKey(key)) return { ...this.status(), error: 'invalid' }
        if (!this.secure()) throw new Error('storage')
        const sealed = this.vault.encryptString(key)
        if (!sealed.length || this.vault.decryptString(sealed) !== key) throw new Error('storage')
        writeFileSync(tmp, sealed, { mode: 0o600, flag: 'wx' })
        renameSync(tmp, this.file)
      }
      return this.status()
    } catch {
      try { unlinkSync(tmp) } catch { /* 临时文件尚未生成 */ }
      return { ...this.status(), error: 'storage' }
    }
  }
}
