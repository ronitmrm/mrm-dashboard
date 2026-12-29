const loginIdDomain = "mrmpl.com"

/** Sign-in needs an email form, so a short ID like "w101" is kept as w101@mrmpl.com. */
export function normalizeLoginId(value: string) {
  const loginId = value.trim().toLowerCase()
  return !loginId || loginId.includes("@") ? loginId : `${loginId}@${loginIdDomain}`
}

/** Only characters sign-in accepts: letters, numbers, dot, dash, underscore and plus. */
export function isValidLoginId(loginId: string) {
  return (
    loginId.length <= 254 &&
    /^[a-z0-9_+-]+(\.[a-z0-9_+-]+)*@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(loginId)
  )
}
