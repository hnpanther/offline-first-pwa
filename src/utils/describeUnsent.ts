import type { UnsentCounts } from '@/services/sync/unsentByOwner'

/** «۲ لاگ‌شیت، ۱ فایل پیوست» — the kinds that are waiting and only those. */
export function describeUnsent(counts: UnsentCounts): string {
  const kinds: Array<[number, string]> = [
    [counts.rounds + counts.archives, 'لاگ‌شیت'], [counts.forms, 'فرم'],
    [counts.files, 'فایل پیوست'], [counts.nfc, 'گزارش خرابی NFC']
  ]
  return kinds.filter(([count]) => count > 0).map(([count, name]) => `${count.toLocaleString('fa-IR')} ${name}`).join('، ')
}
