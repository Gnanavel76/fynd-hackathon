export function createIdempotencyKey(): string {
  if (typeof crypto === "undefined" || !crypto.getRandomValues) {
    throw new Error("Secure order submission is unavailable in this browser.")
  }

  return crypto.randomUUID()
}

export function getStoredIdempotencyKey(storageKey: string) {
  try {
    const key = window.sessionStorage.getItem(storageKey)
    return key && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(key)
      ? key
      : null
  } catch {
    return null
  }
}

export function storeIdempotencyKey(
  storageKey: string,
  idempotencyKey: string
) {
  try {
    window.sessionStorage.setItem(storageKey, idempotencyKey)
    return true
  } catch {
    return false
  }
}

export function clearStoredIdempotencyKey(storageKey: string) {
  try {
    window.sessionStorage.removeItem(storageKey)
  } catch {
    return false
  }
  return true
}
