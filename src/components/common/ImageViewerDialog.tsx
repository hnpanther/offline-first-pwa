import { useEffect, useRef, useState } from 'react'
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
import { apiClient, ApiError } from '@/services/api/client'
import { imageErrorMessage } from '@/utils/referenceDocuments'

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const
const DEFAULT_ZOOM = 2
const FA_NUMBER = new Intl.NumberFormat('fa-IR')

export interface ImageViewerDialogProps {
  open: boolean
  /** Path on the API, e.g. `/api/log-sheets/42/documents/7`; the request carries the session token. */
  path: string | null
  title: string
  onClose: () => void
}

/**
 * The viewer for a reference document that is a JPG or PNG picture (backend V64) — the PDF
 * viewer's sibling, with the same full-screen dialog and zoom, so closing it leaves the operator
 * exactly where they were and touches nothing they typed.
 *
 * The bytes are downloaded with the session token (an `<img src>` cannot send one) and shown from
 * an object URL that is released on close. Nothing is stored on the device: online only, as every
 * reference document is in phase 1.
 *
 * A picture is fitted to the screen width at 100 % and never enlarged past its own pixels there;
 * the zoom steps scale from that.
 */
export function ImageViewerDialog({ open, path, title, onClose }: ImageViewerDialogProps) {
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null)
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [available, setAvailable] = useState(0)
  const [zoom, setZoom] = useState(DEFAULT_ZOOM)
  const scroller = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open || !path) return
    let cancelled = false
    let url: string | null = null
    const controller = new AbortController()
    setStatus({ text: 'در حال باز کردن سند…', error: false })
    setObjectUrl(null)
    setNatural(null)
    setZoom(DEFAULT_ZOOM)
    ;(async () => {
      try {
        // fetchBlob reports reachability and a 401 itself, as every request through the client does.
        const blob = await apiClient.fetchBlob(path, controller.signal)
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setObjectUrl(url)
      } catch (error) {
        if (cancelled) return
        console.warn('Reference document image could not be downloaded', error)
        setStatus({ text: imageErrorMessage(error instanceof ApiError ? error.status : 0), error: true })
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [open, path])

  useEffect(() => {
    if (!open) return
    const measure = () => setAvailable(Math.max(240, (scroller.current?.clientWidth ?? 0) - 24))
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open, objectUrl])

  const fit = natural && available ? Math.min(1, available / natural.width) : 1
  const width = natural ? Math.floor(natural.width * fit * ZOOM_STEPS[zoom]) : undefined
  const ready = natural != null

  return (
    <Dialog
      fullScreen
      open={open}
      onClose={onClose}
      aria-labelledby="reference-image-viewer-title"
    >
      <AppBar position="relative" color="default" elevation={1}>
        <Toolbar variant="dense" sx={{ gap: 1 }}>
          <IconButton edge="start" onClick={onClose} aria-label="بستن سند">
            <CloseIcon />
          </IconButton>
          <Typography id="reference-image-viewer-title" variant="subtitle1" noWrap sx={{ flex: 1, minWidth: 0 }}>
            {title}
          </Typography>
          <IconButton
            onClick={() => setZoom(z => Math.max(0, z - 1))}
            disabled={!ready || zoom === 0}
            aria-label="کوچک‌نمایی"
          >
            <ZoomOutIcon />
          </IconButton>
          <Typography variant="caption" sx={{ minWidth: 40, textAlign: 'center' }}>
            {FA_NUMBER.format(Math.round(ZOOM_STEPS[zoom] * 100))}٪
          </Typography>
          <IconButton
            onClick={() => setZoom(z => Math.min(ZOOM_STEPS.length - 1, z + 1))}
            disabled={!ready || zoom === ZOOM_STEPS.length - 1}
            aria-label="بزرگ‌نمایی"
          >
            <ZoomInIcon />
          </IconButton>
        </Toolbar>
      </AppBar>
      <Box
        ref={scroller}
        data-reference-viewer-body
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
        {objectUrl && (
          <img
            src={objectUrl}
            alt={title}
            data-reference-image
            onLoad={event => {
              const img = event.currentTarget
              setNatural({ width: img.naturalWidth, height: img.naturalHeight })
              setStatus(null)
            }}
            onError={() => {
              setObjectUrl(null)
              setStatus({ text: imageErrorMessage(null), error: true })
            }}
            style={{
              display: ready ? 'block' : 'none',
              margin: '0 auto',
              width,
              maxWidth: 'none',
              height: 'auto',
              background: '#fff',
              boxShadow: '0 1px 4px rgba(0,0,0,.25)'
            }}
          />
        )}
      </Box>
    </Dialog>
  )
}
