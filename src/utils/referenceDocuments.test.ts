import { describe, expect, it } from 'vitest'
import {
  assetDocuments,
  documentMimeType,
  formatDocumentSize,
  imageErrorMessage,
  isImageDocument,
  mapReferenceDocuments,
  referenceDocumentPath,
  templateDocuments
} from '@/utils/referenceDocuments'
import { isPdfNetworkFailure, pdfErrorMessage } from '@/services/pdf/pdfjs'
import type { ReferenceDocumentDto } from '@/services/api'

function dto(overrides: Partial<ReferenceDocumentDto> = {}): ReferenceDocumentDto {
  return {
    id: 7,
    title: 'دفترچه پمپ',
    fileName: 'pump.pdf',
    sizeBytes: 2_500_000,
    revision: 1,
    ownerType: 'ASSET_CLASS',
    ownerId: 3,
    ...overrides
  }
}

describe('mapReferenceDocuments', () => {
  it('stores ids as strings and keeps what the viewer needs', () => {
    expect(mapReferenceDocuments([dto({ description: '  بخش ۴  ' })])).toEqual([{
      id: '7',
      title: 'دفترچه پمپ',
      description: 'بخش ۴',
      fileName: 'pump.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2_500_000,
      revision: 1,
      ownerType: 'ASSET_CLASS',
      ownerId: '3'
    }])
  })

  it("keeps a picture's type, and takes anything else for the PDF every document used to be", () => {
    const [jpeg, png, older, unknown] = mapReferenceDocuments([
      dto({ id: 1, mimeType: 'image/jpeg' }),
      dto({ id: 2, mimeType: 'image/png' }),
      dto({ id: 3 }),
      dto({ id: 4, mimeType: 'image/svg+xml' })
    ])
    expect(jpeg.mimeType).toBe('image/jpeg')
    expect(png.mimeType).toBe('image/png')
    expect(older.mimeType).toBe('application/pdf')
    // The server refuses SVG; a build that met one would still not hand it to an image element.
    expect(unknown.mimeType).toBe('application/pdf')
  })

  it('drops a row the device could not open rather than showing a button that can only fail', () => {
    const rows = [
      dto({ id: undefined as unknown as number }),
      dto({ ownerType: 'SOMETHING_NEW' }),
      dto({ title: '   ' }),
      dto({ ownerId: null as unknown as number }),
      dto({ id: 9 })
    ]
    expect(mapReferenceDocuments(rows).map(d => d.id)).toEqual(['9'])
  })

  it('treats an absent or malformed list as none', () => {
    expect(mapReferenceDocuments(undefined)).toEqual([])
    expect(mapReferenceDocuments(null)).toEqual([])
    expect(mapReferenceDocuments('nope' as unknown as ReferenceDocumentDto[])).toEqual([])
  })

  it('never shows a negative size or a revision below one', () => {
    const [doc] = mapReferenceDocuments([dto({ sizeBytes: -5, revision: 0 })])
    expect(doc.sizeBytes).toBe(0)
    expect(doc.revision).toBe(1)
  })
})

describe('which documents each screen shows', () => {
  const documents = mapReferenceDocuments([
    dto({ id: 1, ownerType: 'TEMPLATE', ownerId: 10, title: 'روش اجرا' }),
    dto({ id: 2, ownerType: 'ASSET', ownerId: 7, title: 'پلاک پمپ ۷' }),
    dto({ id: 3, ownerType: 'ASSET_CLASS', ownerId: 3, title: 'دفترچه کلاس' }),
    dto({ id: 4, ownerType: 'ASSET', ownerId: 8, title: 'پلاک پمپ ۸' }),
    // Linked to the asset and to its class: shown once.
    dto({ id: 2, ownerType: 'ASSET_CLASS', ownerId: 3, title: 'پلاک پمپ ۷' })
  ])

  it('the round header shows the template only', () => {
    expect(templateDocuments(documents).map(d => d.id)).toEqual(['1'])
    expect(templateDocuments(undefined)).toEqual([])
  })

  it("an asset's card shows its own documents, then its class's, each once", () => {
    expect(assetDocuments(documents, '7', '3').map(d => d.id)).toEqual(['2', '3'])
    expect(assetDocuments(documents, 8, 3).map(d => d.id)).toEqual(['4', '3', '2'])
  })

  it('an asset with no class, or a class no document names, gets only its own', () => {
    expect(assetDocuments(documents, '7', undefined).map(d => d.id)).toEqual(['2'])
    expect(assetDocuments(documents, '99', '99')).toEqual([])
  })
})

describe('referenceDocumentPath', () => {
  it('reads every document through the round or the form that listed it', () => {
    expect(referenceDocumentPath({ kind: 'round', serverId: 42 }, '7')).toBe('/api/log-sheets/42/documents/7')
    expect(referenceDocumentPath({ kind: 'form', formId: '5' }, '9')).toBe('/api/forms/5/documents/9')
  })

  it('encodes what it is given, so an id cannot change the path', () => {
    expect(referenceDocumentPath({ kind: 'round', serverId: '1/../2' }, '3?x')).toBe('/api/log-sheets/1%2F..%2F2/documents/3%3Fx')
  })
})

describe('formatDocumentSize', () => {
  it('says how large a download is in Persian units', () => {
    expect(formatDocumentSize(512)).toBe('۵۱۲ بایت')
    expect(formatDocumentSize(2048)).toBe('۲ کیلوبایت')
    expect(formatDocumentSize(2.5 * 1024 * 1024)).toBe('۲٫۵ مگابایت')
    expect(formatDocumentSize(0)).toBe('')
  })
})

describe('pictures (backend V64)', () => {
  it('opens a JPG or PNG in the image viewer and everything else in the PDF viewer', () => {
    expect(isImageDocument({ mimeType: 'image/jpeg' })).toBe(true)
    expect(isImageDocument({ mimeType: 'image/png' })).toBe(true)
    expect(isImageDocument({ mimeType: 'application/pdf' })).toBe(false)
    // A listing stored before the field existed has none: it was a PDF.
    expect(isImageDocument({})).toBe(false)
    expect(documentMimeType(null)).toBe('application/pdf')
  })

  it('names why a picture did not open', () => {
    expect(imageErrorMessage(null)).toBe('فایل این تصویر خراب است و نمایش داده نمی‌شود.')
    expect(imageErrorMessage(0)).toBe('ارتباط با سرور برقرار نشد؛ این سند فقط با اتصال به سرور باز می‌شود.')
    expect(imageErrorMessage(401)).toBe('نشست شما به پایان رسیده است. دوباره وارد شوید.')
    expect(imageErrorMessage(403)).toBe('دسترسی به این سند را ندارید.')
    expect(imageErrorMessage(404)).toBe('این سند دیگر منتشر نیست یا پیدا نشد.')
    expect(imageErrorMessage(503)).toBe('فضای ذخیره‌سازی فایل در دسترس نیست. چند دقیقه بعد دوباره تلاش کنید.')
    expect(imageErrorMessage(500)).toBe('باز کردن سند ممکن نشد.')
  })
})

describe('pdfErrorMessage', () => {
  it('names the reason in words an operator can act on', () => {
    expect(pdfErrorMessage({ name: 'ResponseException', status: 403 })).toBe('دسترسی به این سند را ندارید.')
    expect(pdfErrorMessage({ name: 'ResponseException', status: 404 })).toBe('این سند دیگر منتشر نیست یا پیدا نشد.')
    expect(pdfErrorMessage({ name: 'ResponseException', status: 401 })).toBe('نشست شما به پایان رسیده است. دوباره وارد شوید.')
    expect(pdfErrorMessage({ name: 'PasswordException' })).toBe('این سند رمز دارد و در برنامه باز نمی‌شود.')
    expect(pdfErrorMessage({ name: 'InvalidPDFException' })).toBe('فایل این سند خراب است یا PDF نیست.')
    expect(pdfErrorMessage(new TypeError('Failed to fetch')))
      .toBe('ارتباط با سرور برقرار نشد؛ این سند فقط با اتصال به سرور باز می‌شود.')
    expect(pdfErrorMessage({ name: 'ResponseException', status: 0 }))
      .toBe('ارتباط با سرور برقرار نشد؛ این سند فقط با اتصال به سرور باز می‌شود.')
    expect(pdfErrorMessage({ name: 'ResponseException', status: 503 }))
      .toBe('فضای ذخیره‌سازی فایل در دسترس نیست. چند دقیقه بعد دوباره تلاش کنید.')
    expect(pdfErrorMessage(new Error('something odd'))).toBe('باز کردن سند ممکن نشد.')
  })
})

describe('isPdfNetworkFailure', () => {
  it('recognises the shape pdf.js 6 throws when the site server is down', () => {
    // Captured live: the refused fetch arrives wrapped, with no status.
    expect(isPdfNetworkFailure({ name: 'UnknownErrorException', message: 'Failed to fetch' })).toBe(true)
    expect(isPdfNetworkFailure(new TypeError('Failed to fetch'))).toBe(true)
    expect(isPdfNetworkFailure({ name: 'ResponseException', status: 0 })).toBe(true)
  })

  it('never takes an answer from the server, or a bad file, for a dropped link', () => {
    expect(isPdfNetworkFailure({ name: 'ResponseException', status: 404 })).toBe(false)
    expect(isPdfNetworkFailure({ name: 'ResponseException', status: 401 })).toBe(false)
    expect(isPdfNetworkFailure({ name: 'InvalidPDFException', message: 'Invalid PDF structure.' })).toBe(false)
    expect(isPdfNetworkFailure({ name: 'PasswordException', message: 'No password given' })).toBe(false)
    expect(isPdfNetworkFailure(new Error('something odd'))).toBe(false)
  })
})
