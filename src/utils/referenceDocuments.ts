import type { ReferenceDocument, ReferenceDocumentOwnerType } from '@/types'
import type { ReferenceDocumentDto } from '@/services/api'
import { toIdString } from '@/utils/ids'

/**
 * Reference documents (backend V60, roadmap §61 A) on the device: the listing the bundle and the
 * form catalogue carry, and which part of it each screen shows. Pure, so the rules are tested
 * without a database or a network.
 */

const OWNER_TYPES: ReadonlySet<string> = new Set(['TEMPLATE', 'FORM', 'ASSET', 'ASSET_CLASS'])

/**
 * The server's listing as the device stores it. A row the device cannot open — no id, no owner it
 * knows, no title — is dropped rather than shown as a button that can only fail.
 */
export function mapReferenceDocuments(dtos: ReadonlyArray<ReferenceDocumentDto> | null | undefined): ReferenceDocument[] {
  if (!Array.isArray(dtos)) return []
  const documents: ReferenceDocument[] = []
  for (const dto of dtos) {
    if (!dto || dto.id == null || dto.ownerId == null || !OWNER_TYPES.has(dto.ownerType)) continue
    const title = typeof dto.title === 'string' ? dto.title.trim() : ''
    if (!title) continue
    const description = typeof dto.description === 'string' ? dto.description.trim() : ''
    documents.push({
      id: toIdString(dto.id),
      title,
      ...(description ? { description } : {}),
      fileName: typeof dto.fileName === 'string' && dto.fileName ? dto.fileName : `${title}.pdf`,
      sizeBytes: Number.isFinite(dto.sizeBytes) && dto.sizeBytes > 0 ? dto.sizeBytes : 0,
      revision: Number.isInteger(dto.revision) && dto.revision > 0 ? dto.revision : 1,
      ownerType: dto.ownerType as ReferenceDocumentOwnerType,
      ownerId: toIdString(dto.ownerId)
    })
  }
  return documents
}

/** What the round header shows: the template's own documents. */
export function templateDocuments(documents: ReadonlyArray<ReferenceDocument> | undefined): ReferenceDocument[] {
  return (documents ?? []).filter(d => d.ownerType === 'TEMPLATE')
}

/**
 * What one asset's card shows: the asset's own documents, then its class's. A document linked to
 * both appears once. `classId` is the class frozen on the round's entry — the class the round's
 * form was built from, which is also the class the server checks when the document is opened.
 */
export function assetDocuments(
  documents: ReadonlyArray<ReferenceDocument> | undefined,
  assetId: string | number | null | undefined,
  classId: string | number | null | undefined
): ReferenceDocument[] {
  const asset = assetId == null ? '' : toIdString(assetId)
  const assetClass = classId == null ? '' : toIdString(classId)
  const seen = new Set<string>()
  const result: ReferenceDocument[] = []
  const take = (d: ReferenceDocument) => {
    if (seen.has(d.id)) return
    seen.add(d.id)
    result.push(d)
  }
  for (const d of documents ?? []) if (asset && d.ownerType === 'ASSET' && d.ownerId === asset) take(d)
  for (const d of documents ?? []) if (assetClass && d.ownerType === 'ASSET_CLASS' && d.ownerId === assetClass) take(d)
  return result
}

const SIZE_FORMAT = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 })

/** «۲٫۴ مگابایت» — how large a download the operator is about to start over plant Wi-Fi. */
export function formatDocumentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${SIZE_FORMAT.format(bytes)} بایت`
  if (bytes < 1024 * 1024) return `${SIZE_FORMAT.format(bytes / 1024)} کیلوبایت`
  return `${SIZE_FORMAT.format(bytes / (1024 * 1024))} مگابایت`
}

/** Where a document is read: always through the round or the form that listed it. */
export type ReferenceDocumentSource =
  | { kind: 'round'; serverId: string | number }
  | { kind: 'form'; formId: string | number }

export function referenceDocumentPath(source: ReferenceDocumentSource, documentId: string): string {
  const owner = source.kind === 'round'
    ? `log-sheets/${encodeURIComponent(String(source.serverId))}`
    : `forms/${encodeURIComponent(String(source.formId))}`
  return `/api/${owner}/documents/${encodeURIComponent(documentId)}`
}
