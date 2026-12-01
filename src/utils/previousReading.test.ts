import { describe, expect, it } from 'vitest'
import { previousReadingText, showsPreviousReading } from '@/utils/previousReading'

describe('previousReadingText', () => {
  it('matches the parameter key without regard to case', () => {
    expect(previousReadingText({ Temp: '70 · 1404/09/04 08:10' }, 'temp')).toBe('70 · 1404/09/04 08:10')
  })

  it('is absent when the server sent nothing for that parameter', () => {
    expect(previousReadingText(undefined, 'temp')).toBeUndefined()
    expect(previousReadingText({ amp: '11 · 1404/09/01 07:00' }, 'temp')).toBeUndefined()
  })
})

describe('showsPreviousReading', () => {
  it('is the types an operator compares with the last value', () => {
    expect(showsPreviousReading('number')).toBe(true)
    expect(showsPreviousReading('select')).toBe(true)
    expect(showsPreviousReading('multiselect')).toBe(true)
    expect(showsPreviousReading('image')).toBe(false)
    expect(showsPreviousReading('audio')).toBe(false)
    expect(showsPreviousReading('video')).toBe(false)
  })
})