import { useState } from 'react'
import { Box, Button, Typography } from '@mui/material'
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined'
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined'
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined'
import { useAppStore } from '@/store'
import { canReachServer } from '@/utils/connectivity'
import {
  formatDocumentSize,
  isImageDocument,
  referenceDocumentPath,
  type ReferenceDocumentSource
} from '@/utils/referenceDocuments'
import type { ReferenceDocument } from '@/types'
import { PdfViewerDialog } from './PdfViewerDialog'
import { ImageViewerDialog } from './ImageViewerDialog'

/** Shown beside every list, because the listing is there offline and the bytes are not. */
export const REFERENCE_DOCUMENT_OFFLINE_NOTE = 'این سند فقط با اتصال به سرور باز می‌شود'

export interface ReferenceDocumentListProps {
  documents: ReadonlyArray<ReferenceDocument>
  /** The round or the form that listed them; the server opens a document only through it. */
  source: ReferenceDocumentSource | null
  heading: string
}

/**
 * The reference documents of a round, an asset or a form (backend V60), each a button that opens
 * the bundled viewer — the PDF viewer, or for a JPG or PNG picture (V64) the image viewer, chosen
 * by the type the server proved at upload. Nothing renders when there are none.
 *
 * The listing comes with the bundle or the form catalogue, so it shows offline and the operator
 * can see what exists. Opening needs the server (phase 1 keeps no copy on the device), and the
 * list says so whenever the app believes it cannot reach it.
 *
 * Two different «cannot»s. With no network at all (`isOnline` false), or a round raised on this
 * device and not yet given a server id, there is nothing to try: the buttons are disabled. A
 * server merely *believed* unreachable (`serverReachable` false) keeps them enabled beside the
 * note, because nothing probes the server on an idle tablet — that flag stays false until some
 * request succeeds, and disabled buttons would stay disabled after the site server came back
 * (found live, 2026-12-08). A tap then tries; a success marks the server reachable for the whole
 * app, a failure says «ارتباط با سرور برقرار نشد…» in the viewer.
 */
export function ReferenceDocumentList({ documents, source, heading }: ReferenceDocumentListProps) {
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const [opened, setOpened] = useState<ReferenceDocument | null>(null)

  if (documents.length === 0) return null
  const openable = source != null && isOnline
  const showOfflineNote = !openable || !canReachServer(isOnline, serverReachable)
  const openedPath = opened && source ? referenceDocumentPath(source, opened.id) : null
  const openedIsImage = opened != null && isImageDocument(opened)

  return (
    <Box component="section" aria-label={heading} data-reference-documents sx={{ mb: 1.5 }}>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
        {heading}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
        {documents.map(document => {
          const size = formatDocumentSize(document.sizeBytes)
          return (
            <Button
              key={document.id}
              size="small"
              variant="outlined"
              startIcon={isImageDocument(document) ? <ImageOutlinedIcon /> : <PictureAsPdfOutlinedIcon />}
              disabled={!openable}
              onClick={() => setOpened(document)}
              data-reference-document={document.id}
              title={document.description || undefined}
              sx={{ textTransform: 'none', maxWidth: '100%' }}
            >
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {document.title}
                {document.revision > 1 && ` (ویرایش ${new Intl.NumberFormat('fa-IR').format(document.revision)})`}
              </Box>
              {size && (
                <Box component="span" sx={{ ml: 0.75, color: 'text.secondary', fontSize: '0.75em', whiteSpace: 'nowrap' }}>
                  {size}
                </Box>
              )}
            </Button>
          )
        })}
      </Box>
      {showOfflineNote && (
        <Typography
          variant="caption"
          color="text.secondary"
          component="div"
          data-reference-documents-offline
          sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}
        >
          <CloudOffOutlinedIcon sx={{ fontSize: 14 }} />
          {REFERENCE_DOCUMENT_OFFLINE_NOTE}
        </Typography>
      )}
      <PdfViewerDialog
        open={opened != null && !openedIsImage}
        path={openedIsImage ? null : openedPath}
        title={opened?.title ?? ''}
        onClose={() => setOpened(null)}
      />
      <ImageViewerDialog
        open={openedIsImage}
        path={openedIsImage ? openedPath : null}
        title={opened?.title ?? ''}
        onClose={() => setOpened(null)}
      />
    </Box>
  )
}
