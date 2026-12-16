import { describe, expect, it } from 'vitest'
import { restAfter } from './climbing'

describe('restAfter', () => {
  it('limit boulders always get the full rest', () => {
    expect(restAfter(180, true, 5, 5, true)).toBe(180)
    expect(restAfter(180, true, 3, 5, false)).toBe(180)
  })
  it('volume: longer on the hardest level, shorter after an easy flash, never none', () => {
    // violet = 3, rouge = 4 (top target)
    expect(restAfter(90, false, 4, 4, true)).toBe(120)
    expect(restAfter(90, false, 4, 4, false)).toBe(120)
    expect(restAfter(90, false, 3, 4, false)).toBe(90)
    expect(restAfter(90, false, 3, 4, true)).toBe(60)
    expect(restAfter(60, false, 1, 2, true)).toBe(30)
  })
})

describe('restAfter, soft sessions', () => {
  it('technique and mixed volume part: no longer rest on their top level', () => {
    // technique: base 60, no top boost (topIdx = Infinity)
    expect(restAfter(60, false, 2, Infinity, true)).toBe(30)
    expect(restAfter(60, false, 2, Infinity, false)).toBe(60)
    // mixed volume part: violets only, base 90
    expect(restAfter(90, false, 3, Infinity, false)).toBe(90)
    expect(restAfter(90, false, 3, Infinity, true)).toBe(60)
  })
})
