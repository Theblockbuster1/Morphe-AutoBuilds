import { registerPlugin } from '@capacitor/core'
import type { InstalledApp } from './model'

export interface MorpheBridgePlugin {
  getInstalledApps(): Promise<{ apps: InstalledApp[] }>
  getSecret(options: { key: string }): Promise<{ value: string | null }>
  setSecret(options: { key: string; value: string }): Promise<void>
  deleteSecret(options: { key: string }): Promise<void>
}

const memory = new Map<string, string>()

function readSecret(key: string): string | null {
  try {
    return localStorage.getItem(`morphe.${key}`)
  } catch {
    return memory.get(key) ?? null
  }
}

const web: MorpheBridgePlugin = {
  async getInstalledApps() {
    return { apps: FIXTURE_INSTALLED }
  },
  async getSecret({ key }) {
    return { value: readSecret(key) }
  },
  async setSecret({ key, value }) {
    try {
      localStorage.setItem(`morphe.${key}`, value)
    } catch {
      memory.set(key, value)
    }
  },
  async deleteSecret({ key }) {
    try {
      localStorage.removeItem(`morphe.${key}`)
    } catch {
      memory.delete(key)
    }
  },
}

export const Bridge = registerPlugin<MorpheBridgePlugin>('MorpheBridge', { web })

/** Browser stand-in for PackageManager. Versions are chosen to exercise verdicts. */
export const FIXTURE_INSTALLED: InstalledApp[] = [
  {
    packageName: 'com.google.android.youtube',
    name: 'YouTube',
    versionName: '21.35.448',
    versionCode: null,
    iconUrl: null,
  },
  {
    packageName: 'com.google.android.apps.youtube.music',
    name: 'YouTube Music',
    versionName: '9.50.51',
    versionCode: null,
    iconUrl: null,
  },
  {
    packageName: 'com.reddit.frontpage',
    name: 'Reddit',
    versionName: '2024.01.0',
    versionCode: null,
    iconUrl: null,
  },
  {
    packageName: 'com.instagram.android',
    name: 'Instagram',
    versionName: '350.0.0.0',
    versionCode: null,
    iconUrl: null,
  },
  {
    packageName: 'com.spotify.music',
    name: 'Spotify',
    versionName: '8.9.50.456',
    versionCode: null,
    iconUrl: null,
  },
  {
    packageName: 'com.discord',
    name: 'Discord',
    versionName: '250.0',
    versionCode: null,
    iconUrl: null,
  },
  {
    packageName: 'com.zhiliaoapp.musically',
    name: 'TikTok',
    versionName: '36.0.4',
    versionCode: null,
    iconUrl: null,
  },
  {
    packageName: 'com.android.notes.sample',
    name: 'Notes',
    versionName: '4.2.0',
    versionCode: 42,
    iconUrl: null,
  },
]
