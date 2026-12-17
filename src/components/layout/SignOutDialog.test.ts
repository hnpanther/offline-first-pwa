import { describe, expect, it } from 'vitest'
import { describeUnsentAtSignOut, totalUnsent } from '@/components/layout/SignOutDialog'

describe('the unsent count at sign-out', () => {
  const none = { rounds: 0, archives: 0, forms: 0, files: 0, nfc: 0 }

  it('is zero when nothing is waiting, so the dialog is skipped', () => {
    expect(totalUnsent(none)).toBe(0)
  })

  it('names each kind that is waiting and only those', () => {
    const text = describeUnsentAtSignOut({ ...none, rounds: 2, archives: 1, files: 4 })
    expect(text).toContain('3 لاگ‌شیت')
    expect(text).toContain('4 فایل پیوست')
    expect(text).not.toContain('فرم ')
    expect(text).toContain('پاک نمی‌کند')
  })

  it('counts every kind of operator work', () => {
    expect(totalUnsent({ rounds: 1, archives: 1, forms: 1, files: 1, nfc: 1 })).toBe(5)
  })
})
