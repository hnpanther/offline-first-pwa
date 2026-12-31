import { describe, expect, it } from 'vitest'
import { describeUnsent } from '@/utils/describeUnsent'

describe('the unsent count at sign-out', () => {
  const none = { rounds: 0, archives: 0, forms: 0, files: 0, nfc: 0 }

  it('names each kind that is waiting and only those', () => {
    expect(describeUnsent({ ...none, rounds: 2, archives: 1, files: 4 })).toBe('۳ لاگ‌شیت، ۴ فایل پیوست')
    expect(describeUnsent({ ...none, forms: 1, nfc: 2 })).toBe('۱ فرم، ۲ گزارش خرابی NFC')
    expect(describeUnsent(none)).toBe('')
  })
})
