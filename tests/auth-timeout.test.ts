import { afterEach, describe, expect, it, vi } from "vitest"

import { withAuthTimeout } from "@/lib/supabase/auth-timeout"

describe("withAuthTimeout", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("returns the call's result when it settles in time", async () => {
    await expect(withAuthTimeout(Promise.resolve("ok"), "fallback", "test", 50)).resolves.toBe("ok")
  })

  it("returns the fallback when the call hangs past the timeout", async () => {
    vi.useFakeTimers()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const never = new Promise<string>(() => {})
    const result = withAuthTimeout(never, "fallback", "test", 100)
    await vi.advanceTimersByTimeAsync(100)
    await expect(result).resolves.toBe("fallback")
  })

  it("returns the fallback when the call rejects", async () => {
    await expect(withAuthTimeout(Promise.reject(new Error("fetch failed")), "fallback", "test", 50)).resolves.toBe(
      "fallback"
    )
  })
})
