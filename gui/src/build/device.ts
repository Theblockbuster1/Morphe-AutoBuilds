/** A page the user can open. Adds the device code when the provider did not. */
export function deviceSignInUrl(verificationUri: string, userCode: string, complete?: string | null): string {
  const explicit = complete?.trim()
  if (explicit) return explicit
  try {
    const url = new URL(verificationUri)
    if (userCode && !url.searchParams.has('user_code')) url.searchParams.set('user_code', userCode)
    return url.toString()
  } catch {
    return verificationUri
  }
}
