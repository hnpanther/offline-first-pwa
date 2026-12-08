import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AppBar,
  Box,
  CircularProgress,
  Dialog,
  IconButton,
  Toolbar,
  Typography
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import ZoomInIcon from '@mui/icons-material/ZoomIn'
import ZoomOutIcon from '@mui/icons-material/ZoomOut'
import { apiClient } from '@/services/api/client'
import {
  isPdfNetworkFailure,
  openPdf,
  pdfErrorMessage,
  pdfErrorStatus,
  type PdfDocument,
  type PdfLoadingTask
} from '@/services/pdf/pdfjs'

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const
const DEFAULT_ZOOM = 2
const FA_NUMBER = new Intl.NumberFormat('fa-IR')

export interface PdfViewerDialogProps {
  open: boolean
  /** Path on the API, e.g. `/api/log-sheets/42/documents/7`; the viewer adds the base URL and token. */
  path: string | null
  title: string
  onClose: () => void
}

/**
 * The in-app PDF viewer for reference documents (backend V60). A full-screen dialog over the page
 * the operator is on, so closing it puts them back exactly where they were: it reads nothing from
 * and writes nothing to the round or the form, and their unsaved answers are untouched.
 *
 * Pages are laid out as placeholders sized from page 1 and drawn as they near the screen, at the
 * device's pixel ratio, so a 200-page manual does not draw 200 canvases up front. Online only:
 * the bytes are fetched in ranges from the server each time and never stored on the device.
 */
export function PdfViewerDialog({ open, path, title, onClose }: PdfViewerDialogProps) {
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [zoom, setZoom] = useState(DEFAULT_ZOOM)
  const [pdfDocument, setPdfDocument] = useState<PdfDocument | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)
  const pagesHost = useRef<HTMLDivElement | null>(null)

  // Load when opened; tear everything down when closed or pointed at another document.
  useEffect(() => {
    if (!open || !path) return
    let cancelled = false
    let task: PdfLoadingTask | null = null
    setStatus({ text: 'در حال باز کردن سند…', error: false })
    setPageCount(0)
    setZoom(DEFAULT_ZOOM)
    setPdfDocument(null)
    ;(async () => {
      try {
        const source = await apiClient.authorizedSource(path)
        if (cancelled) return
        task = await openPdf(source.url, source.headers)
        if (cancelled) {
          void task.destroy()
          return
        }
        const pdf = await task.promise
        if (cancelled) return
        void apiClient.reportStatus(200)
        setPdfDocument(pdf)
        setPageCount(pdf.numPages)
        setStatus(null)
      } catch (error) {
        if (cancelled) return
        // An answer is reported as such; no answer at all marks the server unreachable, as a
        // failed fetch through apiClient does, so the lists disable their buttons and say why.
        const statusCode = pdfErrorStatus(error) ?? (isPdfNetworkFailure(error) ? 0 : null)
        if (statusCode != null) void apiClient.reportStatus(statusCode)
        console.warn('Reference document could not be opened', error)
        setStatus({ text: pdfErrorMessage(error), error: true })
      }
    })()
    return () => {
      cancelled = true
      if (task) void task.destroy()
    }
  }, [open, path])

  const drawPages = useCallback((pdf: PdfDocument, zoomIndex: number) => {
    const host = pagesHost.current
    const root = scroller.current
    if (!host || !root) return () => {}
    let cancelled = false
    const renderTasks = new Set<{ cancel: () => void }>()
    host.replaceChildren()
    let observer: IntersectionObserver | null = null

    const draw = async (holder: HTMLDivElement, scale: number) => {
      if (holder.dataset.drawn === 'true') return
      holder.dataset.drawn = 'true'
      try {
        const page = await pdf.getPage(Number(holder.dataset.page))
        if (cancelled) return
        const ratio = window.devicePixelRatio || 1
        const viewport = page.getViewport({ scale })
        const pixels = page.getViewport({ scale: scale * ratio })
        const canvas = window.document.createElement('canvas')
        canvas.width = Math.floor(pixels.width)
        canvas.height = Math.floor(pixels.height)
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`
        canvas.style.display = 'block'
        canvas.setAttribute('aria-label', `صفحه ${FA_NUMBER.format(Number(holder.dataset.page))}`)
        const render = page.render({ canvas, viewport: pixels })
        renderTasks.add(render)
        try {
          await render.promise
          if (!cancelled) holder.replaceChildren(canvas)
        } finally {
          renderTasks.delete(render)
        }
      } catch (error) {
        if ((error as { name?: string } | null)?.name !== 'RenderingCancelledException') {
          holder.dataset.drawn = ''
          console.warn('Reference document page could not be drawn', error)
        }
      }
    }

    ;(async () => {
      const first = await pdf.getPage(1)
      if (cancelled) return
      const natural = first.getViewport({ scale: 1 })
      const available = Math.max(240, root.clientWidth - 24)
      const scale = (available / natural.width) * ZOOM_STEPS[zoomIndex]
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) void draw(entry.target as HTMLDivElement, scale)
        }
      }, { root, rootMargin: '600px 0px' })
      for (let n = 1; n <= pdf.numPages; n += 1) {
        const holder = window.document.createElement('div')
        holder.dataset.page = String(n)
        holder.style.width = `${Math.floor(natural.width * scale)}px`
        holder.style.minHeight = `${Math.floor(natural.height * scale)}px`
        holder.style.margin = '0 auto 12px'
        holder.style.background = '#fff'
        holder.style.boxShadow = '0 1px 4px rgba(0,0,0,.25)'
        host.appendChild(holder)
        observer.observe(holder)
      }
    })().catch(error => {
      if (!cancelled) console.warn('Reference document could not be laid out', error)
    })

    return () => {
      cancelled = true
      observer?.disconnect()
      renderTasks.forEach(task => task.cancel())
      renderTasks.clear()
    }
  }, [])

  useEffect(() => {
    if (!pdfDocument) return
    return drawPages(pdfDocument, zoom)
  }, [pdfDocument, zoom, drawPages])

  return (
    <Dialog
      fullScreen
      open={open}
      onClose={onClose}
      aria-labelledby="reference-document-viewer-title"
      // Drop the pages when closed: a canvas per page of a long manual is a lot of memory to keep.
      TransitionProps={{ onExited: () => pagesHost.current?.replaceChildren() }}
    >
      <AppBar position="relative" color="default" elevation={1}>
        <Toolbar variant="dense" sx={{ gap: 1 }}>
          <IconButton edge="start" onClick={onClose} aria-label="بستن سند">
            <CloseIcon />
          </IconButton>
          <Typography id="reference-document-viewer-title" variant="subtitle1" noWrap sx={{ flex: 1, minWidth: 0 }}>
            {title}
          </Typography>
          {pageCount > 0 && (
            <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
              {FA_NUMBER.format(pageCount)} صفحه
            </Typography>
          )}
          <IconButton
            onClick={() => setZoom(z => Math.max(0, z - 1))}
            disabled={!pdfDocument || zoom === 0}
            aria-label="کوچک‌نمایی"
          >
            <ZoomOutIcon />
          </IconButton>
          <Typography variant="caption" sx={{ minWidth: 40, textAlign: 'center' }}>
            {FA_NUMBER.format(Math.round(ZOOM_STEPS[zoom] * 100))}٪
          </Typography>
          <IconButton
            onClick={() => setZoom(z => Math.min(ZOOM_STEPS.length - 1, z + 1))}
            disabled={!pdfDocument || zoom === ZOOM_STEPS.length - 1}
            aria-label="بزرگ‌نمایی"
          >
            <ZoomInIcon />
          </IconButton>
        </Toolbar>
      </AppBar>
      <Box
        ref={scroller}
        data-reference-viewer-body
        // PDF pages are laid out left to right whatever the app's direction.
        dir="ltr"
        sx={{ flex: 1, overflow: 'auto', bgcolor: 'grey.200', p: 1.5 }}
      >
        {status && (
          <Box
            role={status.error ? 'alert' : 'status'}
            dir="rtl"
            sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, py: 4,
              color: status.error ? 'error.main' : 'text.secondary' }}
          >
            {!status.error && <CircularProgress size={20} />}
            <Typography variant="body2">{status.text}</Typography>
          </Box>
        )}
        <div ref={pagesHost} />
      </Box>
    </Dialog>
  )
}
