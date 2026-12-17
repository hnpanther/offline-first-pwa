import { describe, expect, it } from 'vitest'
import { STORAGE_FULL_MESSAGE, errorMessageFa, isStorageFullError } from '@/utils/storageError'

describe('a full device on a local save', () => {
  it('is recognised from the browser DOMException', () => {
    const quota = Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' })
    expect(errorMessageFa(quota, 'fallback')).toBe(STORAGE_FULL_MESSAGE)
  })

  it('is recognised when Dexie wraps it', () => {
    const inner = { name: 'QuotaExceededError', code: 22 }
    const dexie = Object.assign(new Error('AbortError'), { name: 'AbortError', inner })
    expect(isStorageFullError(dexie)).toBe(true)
  })

  it('is recognised by its legacy Firefox name', () => {
    expect(isStorageFullError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true)
  })

  it('tells the operator not to clear the app data', () => {
    expect(STORAGE_FULL_MESSAGE).toContain('پاک نکنید')
  })

  it('leaves every other error as it was', () => {
    expect(errorMessageFa(new Error('سرور پاسخ نداد'), 'fallback')).toBe('سرور پاسخ نداد')
    expect(errorMessageFa('not an error', 'fallback')).toBe('fallback')
    expect(errorMessageFa(new Error(''), 'fallback')).toBe('fallback')
  })
})
