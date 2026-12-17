import { blake2b } from 'blakejs'
import nacl from 'tweetnacl'

/**
 * libsodium `crypto_box_seal`, which is what the GitHub Actions secret API expects.
 * The nonce is the first 24 bytes of BLAKE2b(ephemeral public key || recipient public key).
 */
export function sealSecret(secret: string, publicKeyBase64: string): string {
  const sealed = seal(new TextEncoder().encode(secret), base64ToBytes(publicKeyBase64))
  return bytesToBase64(sealed)
}

export function seal(message: Uint8Array, publicKey: Uint8Array): Uint8Array {
  const ephemeral = nacl.box.keyPair()
  const nonce = blake2b(concat(ephemeral.publicKey, publicKey), undefined, 24)
  const boxed = nacl.box(message, nonce, publicKey, ephemeral.secretKey)
  return concat(ephemeral.publicKey, boxed)
}

function concat(left: Uint8Array, right: Uint8Array): Uint8Array {
  const out = new Uint8Array(left.length + right.length)
  out.set(left, 0)
  out.set(right, left.length)
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}
