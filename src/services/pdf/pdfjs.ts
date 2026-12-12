/**
 * pdf.js for the reference-document viewer (backend V60), loaded on first use.
 *
 * Why a bundled library at all: Chrome on Android does not draw a PDF inside a page — it offers a
 * download — and neither does the APK's WebView. So the app carries its own viewer, as the panel
 * does, and nothing is fetched from the internet: the module and its worker are in the build
 * (precached), and the data files a PDF may ask for — character maps, the standard fonts, the
 * image decoders, colour profiles — are copied into `public/vendor/pdfjs/` by
 * `scripts/copy-pdfjs-assets.mjs` and served from the app's own origin.
 *
 * The legacy build, because a plant tablet's WebView can be several Chrome versions behind.
 * Scripting and XFA forms stay off: a manual is read, never run.
 */
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { STORAGE_UNAVAILABLE_MESSAGE } from '@/utils/referenceDocuments'

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
export type PdfDocument = Awaited<ReturnType<PdfJs['getDocument']>['promise']>
export type PdfLoadingTask = ReturnType<PdfJs['getDocument']>

let library: Promise<PdfJs> | null = null

export function loadPdfJs(): Promise<PdfJs> {
  if (!library) {
    library = import('pdfjs-dist/legacy/build/pdf.mjs').then(lib => {
      lib.GlobalWorkerOptions.workerSrc = workerUrl
      return lib
    }).catch(error => {
      // A failed chunk load (an app updated underneath, a dropped link) must be retryable.
      library = null
      throw error
    })
  }
  return library
}

/** The app's own copy of pdf.js's data files, as an absolute URL the worker can fetch. */
export function pdfDataBase(): string {
  return new URL(`${import.meta.env.BASE_URL}vendor/pdfjs/`, window.location.href).href
}

/** Opens a document in byte ranges, so page 1 of a long manual shows before the rest arrives. */
export async function openPdf(url: string, headers: Record<string, string>): Promise<PdfLoadingTask> {
  const lib = await loadPdfJs()
  const base = pdfDataBase()
  return lib.getDocument({
    url,
    httpHeaders: headers,
    withCredentials: false,
    disableAutoFetch: true,
    rangeChunkSize: 256 * 1024,
    enableXfa: false,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`
  })
}

/** The HTTP status a pdf.js failure carries, or `null` when it is not a response at all. */
export function pdfErrorStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}

/**
 * Whether pdf.js never got an answer at all — the site server down, the link dropped. pdf.js 6
 * wraps a refused `fetch` as `UnknownErrorException` («Failed to fetch», no status), so the
 * message is the only sign; an HTTP error carries a status and is not this.
 */
export function isPdfNetworkFailure(error: unknown): boolean {
  const status = pdfErrorStatus(error)
  if (status === 0) return true
  if (status != null) return false
  const name = (error as { name?: unknown } | null)?.name
  if (name === 'PasswordException' || name === 'InvalidPDFException' || name === 'MissingPDFException') {
    return false
  }
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return name === 'UnexpectedResponseException' || /failed to fetch|networkerror|network|load failed/i.test(message)
}

/** The operator's sentence for a failure to open a document; the technical one goes to the console. */
export function pdfErrorMessage(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name
  const status = pdfErrorStatus(error)
  if (name === 'PasswordException') return 'این سند رمز دارد و در برنامه باز نمی‌شود.'
  if (name === 'InvalidPDFException') return 'فایل این سند خراب است یا PDF نیست.'
  if (status === 401) return 'نشست شما به پایان رسیده است. دوباره وارد شوید.'
  if (status === 403) return 'دسترسی به این سند را ندارید.'
  if (status === 404 || name === 'MissingPDFException') return 'این سند دیگر منتشر نیست یا پیدا نشد.'
  if (status === 503) return STORAGE_UNAVAILABLE_MESSAGE
  if (isPdfNetworkFailure(error)) {
    return 'ارتباط با سرور برقرار نشد؛ این سند فقط با اتصال به سرور باز می‌شود.'
  }
  return 'باز کردن سند ممکن نشد.'
}
