import { describe, expect, it } from "vitest"

import { formatBytes, formatDuration, formatRemaining } from "../format"

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [1023, "1.023 B"],
    [1536, "2 KB"],
    [157_286_400, "150 MB"],
    [10 * 1024 ** 3, "10 GB"],
    [1.55 * 1024 ** 3, "1,6 GB"],
  ])("%d → %s", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })
})

describe("formatDuration", () => {
  it.each([
    [0.4, "0:00"],
    [93.4, "1:33"],
    [3725, "1:02:05"],
  ])("%d → %s", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })
})

describe("formatRemaining", () => {
  it.each([
    [0.2, "1 s"],
    [45, "45 s"],
    [130, "2 min"],
    [4000, "1 h 7 min"],
  ])("%d → %s", (seconds, expected) => {
    expect(formatRemaining(seconds)).toBe(expected)
  })
})
