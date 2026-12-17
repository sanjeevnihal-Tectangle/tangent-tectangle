/**
 * Reads lead sheets in whatever shape people actually export them:
 * CSV / TSV / semicolon files (UTF-8 or the UTF-16 tab-separated "CSV" Meta Leads
 * Center downloads), Excel 2003 XML ("XML Spreadsheet" `.xls` from Meta), and
 * `.xlsx` workbooks. Runs in the browser and in Node (tests) — no DOM, no deps.
 *
 * Output is always a plain grid: `string[][]`, first row = headers.
 */

export type SheetFormat = "delimited" | "spreadsheet-xml" | "xlsx"

export interface SheetTable {
  format: SheetFormat
  headers: string[]
  rows: string[][]
}

export class SheetImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SheetImportError"
  }
}

// ---------------------------------------------------------------------------
// Text decoding
// ---------------------------------------------------------------------------

/** UTF-8 / UTF-16 (BOM or BOM-less) → string. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2))
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3))
  // BOM-less UTF-16: lots of zero bytes in one parity.
  const sample = bytes.subarray(0, Math.min(bytes.length, 400))
  let oddZeros = 0
  let evenZeros = 0
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] !== 0) continue
    if (i % 2) oddZeros++
    else evenZeros++
  }
  if (sample.length >= 4 && oddZeros > sample.length / 4) return new TextDecoder("utf-16le").decode(bytes)
  if (sample.length >= 4 && evenZeros > sample.length / 4) return new TextDecoder("utf-16be").decode(bytes)
  return new TextDecoder("utf-8").decode(bytes)
}

// ---------------------------------------------------------------------------
// Delimited text
// ---------------------------------------------------------------------------

function detectDelimiter(text: string): string {
  const firstLine = text.slice(0, 5000).split(/\r?\n/).find((l) => l.trim()) ?? ""
  const counts: Record<string, number> = { "\t": 0, ",": 0, ";": 0, "|": 0 }
  let inQuotes = false
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && ch in counts) counts[ch]! += 1
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]!
  return best[1] > 0 ? best[0] : ","
}

/** RFC 4180-style parser: quoted fields, escaped quotes, newlines inside quotes. */
export function parseDelimited(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false
  const src = text.replace(/^﻿/, "")
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else inQuotes = false
      } else field += ch
      continue
    }
    if (ch === '"' && field.trim() === "") {
      field = ""
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(field)
      field = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else field += ch
  }
  if (field !== "" || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

// ---------------------------------------------------------------------------
// XML helpers (regex based: input is machine-generated spreadsheet XML)
// ---------------------------------------------------------------------------

export function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
    const e = entity.toLowerCase()
    if (e === "amp") return "&"
    if (e === "lt") return "<"
    if (e === "gt") return ">"
    if (e === "quot") return '"'
    if (e === "apos") return "'"
    const code = e.startsWith("#x") ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : ""
  })
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, "")
}

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)
  return match ? match[1]! : null
}

export function isSpreadsheetXml(text: string): boolean {
  const head = text.slice(0, 3000)
  return /urn:schemas-microsoft-com:office:spreadsheet/i.test(head) || (/<\?xml/i.test(head) && /<(ss:)?Workbook/i.test(head))
}

/** Excel 2003 XML Spreadsheet → grid (first worksheet that has rows). */
export function parseSpreadsheetXml(text: string): string[][] {
  const worksheets = text.split(/<(?:ss:)?Worksheet\b/i).slice(1)
  for (const sheet of worksheets.length ? worksheets : [text]) {
    const grid: string[][] = []
    const rowRe = /<(?:ss:)?Row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Row>)/gi
    let rowMatch: RegExpExecArray | null
    while ((rowMatch = rowRe.exec(sheet))) {
      const rowIndex = attr(rowMatch[1] ?? "", "Index")
      if (rowIndex) while (grid.length < Number(rowIndex) - 1) grid.push([])
      const cells: string[] = []
      const cellRe = /<(?:ss:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Cell>)/gi
      let cellMatch: RegExpExecArray | null
      const body = rowMatch[2] ?? ""
      while ((cellMatch = cellRe.exec(body))) {
        const index = attr(cellMatch[1] ?? "", "Index")
        if (index) while (cells.length < Number(index) - 1) cells.push("")
        const data = /<(?:ss:)?Data\b[^>]*>([\s\S]*?)<\/(?:ss:)?Data>/i.exec(cellMatch[2] ?? "")
        cells.push(data ? decodeXmlEntities(stripTags(data[1]!)) : "")
        const span = Number(attr(cellMatch[1] ?? "", "MergeAcross") ?? 0)
        for (let s = 0; s < span; s++) cells.push("")
      }
      grid.push(cells)
    }
    if (grid.some((r) => r.some((c) => c.trim()))) return grid
  }
  return []
}

// ---------------------------------------------------------------------------
// .xlsx (zip + OOXML)
// ---------------------------------------------------------------------------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new SheetImportError("This browser cannot open .xlsx files. Save the sheet as CSV and import that.")
  }
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Minimal zip reader: file name → extractor. */
export function readZipEntries(bytes: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new SheetImportError("This .xlsx file looks damaged (no zip directory).")
  const count = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)
  const entries = new Map<string, () => Promise<Uint8Array>>()
  const names = new TextDecoder()
  for (let n = 0; n < count; n++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = names.decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
    entries.set(name, async () => {
      const localNameLength = view.getUint16(localOffset + 26, true)
      const localExtraLength = view.getUint16(localOffset + 28, true)
      const start = localOffset + 30 + localNameLength + localExtraLength
      const data = bytes.subarray(start, start + compressedSize)
      if (method === 0) return data
      if (method === 8) return inflateRaw(data)
      throw new SheetImportError(`Unsupported compression in .xlsx (method ${method}).`)
    })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? "A"
  let index = 0
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64)
  return index - 1
}

export async function parseXlsx(bytes: Uint8Array): Promise<string[][]> {
  const entries = readZipEntries(bytes)
  const text = async (name: string) => {
    const read = entries.get(name)
    return read ? new TextDecoder().decode(await read()) : null
  }

  // First sheet in workbook order.
  let sheetPath: string | null = null
  const workbook = await text("xl/workbook.xml")
  const rels = await text("xl/_rels/workbook.xml.rels")
  const firstSheet = workbook ? /<sheet\b[^>]*>/i.exec(workbook)?.[0] : undefined
  const relId = firstSheet ? attr(firstSheet, "id") : null
  if (relId && rels) {
    const rel = new RegExp(`<Relationship\\b[^>]*Id="${relId}"[^>]*>`, "i").exec(rels)?.[0]
    const target = rel ? attr(rel, "Target") : null
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`
  }
  if (!sheetPath || !entries.has(sheetPath)) {
    sheetPath = [...entries.keys()].filter((n) => /^xl\/worksheets\/sheet\d*\.xml$/i.test(n)).sort()[0] ?? null
  }
  if (!sheetPath) throw new SheetImportError("No worksheet found in this .xlsx file.")

  const shared: string[] = []
  const sharedXml = await text("xl/sharedStrings.xml")
  if (sharedXml) {
    for (const si of sharedXml.match(/<si\b[\s\S]*?<\/si>/gi) ?? []) {
      const parts = [...si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => m[1]!)
      shared.push(decodeXmlEntities(parts.join("")))
    }
  }

  const sheet = (await text(sheetPath)) ?? ""
  const grid: string[][] = []
  for (const rowMatch of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gi)) {
    const rowNumber = Number(attr(rowMatch[1] ?? "", "r") ?? grid.length + 1)
    while (grid.length < rowNumber - 1) grid.push([])
    const cells: string[] = []
    for (const cellMatch of (rowMatch[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi)) {
      const tag = cellMatch[1] ?? ""
      const ref = attr(tag, "r")
      const col = ref ? columnIndex(ref) : cells.length
      while (cells.length < col) cells.push("")
      const type = attr(tag, "t")
      const inner = cellMatch[2] ?? ""
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(inner)?.[1]
      let value = ""
      if (type === "s") value = shared[Number(v)] ?? ""
      else if (type === "inlineStr") value = decodeXmlEntities([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)].map((m) => m[1]).join(""))
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE"
      else value = v !== undefined ? decodeXmlEntities(v) : ""
      cells[col] = value
    }
    grid.push(cells)
  }
  return grid
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/** Trim, drop blank rows/columns, first non-empty row becomes the header. */
export function gridToTable(grid: string[][], format: SheetFormat): SheetTable {
  const cleaned = grid.map((r) => r.map((c) => (c ?? "").replace(/\u0000/g, "").trim()))
  const nonEmpty = cleaned.filter((r) => r.some((c) => c !== ""))
  if (nonEmpty.length === 0) throw new SheetImportError("The sheet is empty.")
  const [headerRow, ...body] = nonEmpty
  const width = Math.max(headerRow!.length, ...body.map((r) => r.length))
  // Keep columns that have a header or any value.
  const keep = Array.from({ length: width }, (_, i) => i).filter(
    (i) => (headerRow![i] ?? "") !== "" || body.some((r) => (r[i] ?? "") !== "")
  )
  return {
    format,
    headers: keep.map((i, n) => headerRow![i] || `Column ${n + 1}`),
    rows: body.map((r) => keep.map((i) => r[i] ?? "")),
  }
}

/** Pasted text or a decoded text file. */
export function parseSheetText(text: string): SheetTable {
  if (isSpreadsheetXml(text)) return gridToTable(parseSpreadsheetXml(text), "spreadsheet-xml")
  return gridToTable(parseDelimited(text), "delimited")
}

/** Any supported file's bytes. */
export async function readSheetFile(bytes: Uint8Array): Promise<SheetTable> {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return gridToTable(await parseXlsx(bytes), "xlsx")
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new SheetImportError(
      "This is an old binary Excel (.xls) file. Open it in Excel or Google Sheets and save it as .xlsx or CSV, then import again."
    )
  }
  return parseSheetText(decodeText(bytes))
}
