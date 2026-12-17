/**
 * Caps how long a Supabase auth call may block a request.
 *
 * When the auth backend is unreachable (DNS failure, project paused or deleted, network down),
 * `auth-js` retries a token refresh with exponential backoff for up to ~30s. Without a cap, every
 * request that carries a session cookie stalls for that long. On timeout we resolve with
 * `fallback` (treated as "signed out") and let the underlying call finish in the background.
 */
export const AUTH_TIMEOUT_MS = 5_000

let lastWarnedAt = 0

export async function withAuthTimeout<T>(
  call: Promise<T>,
  fallback: T,
  label: string,
  timeoutMs: number = AUTH_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      // Warn at most once a minute so a dead backend doesn't flood the dev console.
      if (Date.now() - lastWarnedAt > 60_000) {
        lastWarnedAt = Date.now()
        console.warn(
          `[auth] ${label} took longer than ${timeoutMs}ms; treating the request as signed out. ` +
            "Check that NEXT_PUBLIC_SUPABASE_URL points to a reachable Supabase project."
        )
      }
      resolve(fallback)
    }, timeoutMs)
  })
  // Swallow a late rejection so it can't surface as an unhandled rejection after we've moved on.
  const guarded = call.catch(() => fallback)
  try {
    return await Promise.race([guarded, timeout])
  } finally {
    clearTimeout(timer)
  }
}
