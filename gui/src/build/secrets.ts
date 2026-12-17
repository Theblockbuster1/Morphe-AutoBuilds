import { registerPlugin } from '@capacitor/core'

interface SecretsPlugin {
  getSecret(options: { key: string }): Promise<{ value: string | null }>
  setSecret(options: { key: string; value: string }): Promise<void>
  deleteSecret(options: { key: string }): Promise<void>
}

const memory = new Map<string, string>()

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(`morphe.secret.${key}`)
  } catch {
    return memory.get(key) ?? null
  }
}

const web: SecretsPlugin = {
  async getSecret({ key }) {
    return { value: readLocal(key) }
  },
  async setSecret({ key, value }) {
    try {
      localStorage.setItem(`morphe.secret.${key}`, value)
    } catch {
      memory.set(key, value)
    }
  },
  async deleteSecret({ key }) {
    try {
      localStorage.removeItem(`morphe.secret.${key}`)
    } catch {
      memory.delete(key)
    }
  },
}

/** GitHub and GitLab tokens. Native storage is encrypted; the browser uses localStorage. */
export const Secrets = registerPlugin<SecretsPlugin>('Secrets', { web })
