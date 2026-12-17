"use client"

import { ArrowLeft, FileSpreadsheet, Loader2, Upload } from "lucide-react"
import { useMemo, useRef, useState, useTransition } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/components/workspace/workspace-provider"
import { importLeadsTableAction } from "@/features/sales/actions"
import { LeadSourceBadge } from "@/features/sales/sales-ui"
import { LEAD_SOURCE_LABELS, LEAD_SOURCES, type LeadSource } from "@/lib/domain/sales"
import {
  buildLeadsFromTable,
  detectColumnMapping,
  LEAD_IMPORT_FIELD_LABELS,
  LEAD_IMPORT_FIELDS,
  type LeadImportField,
} from "@/lib/sales/intake"
import { readSheetFile, parseSheetText, type SheetTable } from "@/lib/sales/sheet-import"

const AUTO = "__auto"
const FORMAT_LABELS: Record<SheetTable["format"], string> = {
  delimited: "Text / CSV",
  "spreadsheet-xml": "Excel XML",
  xlsx: "Excel workbook",
}

type ImportResult = { created: number; skipped: number; errors: { row: number; message: string }[] }

export function ImportLeadsDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: () => void
}) {
  const { workspace } = useWorkspace()
  const fileInput = useRef<HTMLInputElement>(null)
  const [pasted, setPasted] = useState("")
  const [fileName, setFileName] = useState<string | null>(null)
  const [table, setTable] = useState<SheetTable | null>(null)
  const [mapping, setMapping] = useState<LeadImportField[]>([])
  const [defaultSource, setDefaultSource] = useState<string>(AUTO)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [pending, startTransition] = useTransition()

  function reset() {
    setPasted("")
    setFileName(null)
    setTable(null)
    setMapping([])
    setDefaultSource(AUTO)
    setReadError(null)
    setResult(null)
    if (fileInput.current) fileInput.current.value = ""
  }

  function applyTable(next: SheetTable) {
    if (next.rows.length === 0) {
      setReadError("Found a header row but no leads under it.")
      return
    }
    setTable(next)
    setMapping(detectColumnMapping(next.headers, next.rows))
    setReadError(null)
  }

  async function readFile(file: File) {
    setReading(true)
    setReadError(null)
    setFileName(file.name)
    try {
      applyTable(await readSheetFile(new Uint8Array(await file.arrayBuffer())))
    } catch (error) {
      setReadError(error instanceof Error ? error.message : "Couldn't read that file.")
    } finally {
      setReading(false)
    }
  }

  function readPasted() {
    try {
      setFileName(null)
      applyTable(parseSheetText(pasted))
    } catch (error) {
      setReadError(error instanceof Error ? error.message : "Couldn't read that text.")
    }
  }

  function setField(index: number, field: LeadImportField) {
    setMapping((current) =>
      current.map((existing, i) => {
        if (i === index) return field
        // One column per field (extra/ignore can repeat).
        if (existing === field && field !== "extra" && field !== "ignore") return "extra"
        return existing
      })
    )
  }

  const preview = useMemo(() => {
    if (!table) return null
    const source = defaultSource === AUTO ? undefined : (defaultSource as LeadSource)
    const all = buildLeadsFromTable({
      headers: table.headers,
      rows: table.rows,
      mapping,
      defaultSource: source,
      now: new Date().toISOString(),
    })
    return { leads: all.leads.slice(0, 5), ready: all.leads.length, errors: all.errors }
  }, [table, mapping, defaultSource])

  const hasContact = mapping.includes("phone") || mapping.includes("email")

  function submit() {
    if (!table) return
    startTransition(async () => {
      const response = await importLeadsTableAction(workspace.slug, {
        headers: table.headers,
        rows: table.rows,
        mapping,
        defaultSource: defaultSource === AUTO ? null : (defaultSource as LeadSource),
      })
      if (!response.ok) return void toast.error(response.error)
      setResult(response.data)
      toast.success(`Imported ${response.data.created} lead${response.data.created === 1 ? "" : "s"}`)
      onImported()
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Import leads</DialogTitle>
          <DialogDescription>
            Upload a CSV or Excel sheet (including Meta Leads Center downloads). Tangent works out which column is which; check
            the mapping before importing. Leads already in Tangent (same phone or Meta lead ID) are skipped.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-2 text-sm">
            <p>
              <strong>{result.created}</strong> imported, <strong>{result.skipped}</strong> already existed
              {result.errors.length
                ? `, ${result.errors.length} row${result.errors.length === 1 ? " was" : "s were"} skipped:`
                : "."}
            </p>
            {result.errors.length ? <RowErrors errors={result.errors} /> : null}
          </div>
        ) : !table ? (
          <div className="space-y-4">
            <label
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8 text-center text-sm hover:bg-muted/50"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const file = e.dataTransfer.files?.[0]
                if (file) void readFile(file)
              }}
            >
              {reading ? <Loader2 className="size-6 animate-spin" /> : <FileSpreadsheet className="size-6 text-muted-foreground" />}
              <span className="font-medium">{fileName ?? "Choose a file or drop it here"}</span>
              <span className="text-xs text-muted-foreground">.csv, .tsv, .xlsx, or the .xls/.xml file Meta exports</span>
              <input
                ref={fileInput}
                type="file"
                className="sr-only"
                accept=".csv,.tsv,.txt,.xlsx,.xls,.xml,text/csv,text/tab-separated-values,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void readFile(file)
                }}
              />
            </label>
            <div className="space-y-2">
              <Label htmlFor="lead-import-paste" className="text-xs text-muted-foreground">
                Or paste rows copied from a spreadsheet (first row = column names)
              </Label>
              <Textarea
                id="lead-import-paste"
                rows={5}
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                placeholder={"Name\tPhone\tEmail\tCompany\nAsha Rao\t9876543210\tasha@example.com\tRao Foods"}
                className="font-mono text-xs"
              />
            </div>
            {readError ? <p className="text-sm text-destructive">{readError}</p> : null}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="min-w-0 space-y-0.5 text-sm">
              <p className="font-medium break-all">{fileName ?? "Pasted rows"}</p>
              <p className="text-muted-foreground">
                {FORMAT_LABELS[table.format]} · {table.rows.length.toLocaleString()} row{table.rows.length === 1 ? "" : "s"} ·{" "}
                {table.headers.length} columns
              </p>
            </div>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">Columns</h3>
              <div className="grid gap-2 md:grid-cols-2">
                {table.headers.map((header, index) => {
                  const sample = table.rows.find((r) => r[index]?.trim())?.[index] ?? ""
                  return (
                    <div key={`${header}-${index}`} className="flex min-w-0 items-center gap-2 rounded-md border p-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium" title={header}>
                          {header}
                        </p>
                        <p className="truncate text-xs text-muted-foreground" title={sample}>
                          {sample || "—"}
                        </p>
                      </div>
                      <Select value={mapping[index]} onValueChange={(v) => setField(index, v as LeadImportField)}>
                        <SelectTrigger size="sm" className="w-40 shrink-0" aria-label={`${header} column`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {LEAD_IMPORT_FIELDS.map((field) => (
                            <SelectItem key={field} value={field}>
                              {LEAD_IMPORT_FIELD_LABELS[field]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )
                })}
              </div>
            </section>

            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-sm">Lead source</Label>
              <Select value={defaultSource} onValueChange={setDefaultSource}>
                <SelectTrigger size="sm" className="w-56" aria-label="Lead source">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO}>Detect from the sheet</SelectItem>
                  {LEAD_SOURCES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {LEAD_SOURCE_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">
                Preview{" "}
                <span className="font-normal text-muted-foreground">
                  — {preview?.ready.toLocaleString() ?? 0} ready to import
                  {preview?.errors.length ? `, ${preview.errors.length} will be skipped` : ""}
                </span>
              </h3>
              {!hasContact ? (
                <p className="text-sm text-destructive">Choose which column has the phone number or email.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <Table className="table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[18%]">Name</TableHead>
                        <TableHead className="w-[15%]">Phone</TableHead>
                        <TableHead className="w-[22%]">Email</TableHead>
                        <TableHead className="w-[13%]">Source</TableHead>
                        <TableHead>Campaign</TableHead>
                        <TableHead className="w-[15%]">Received</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview?.leads.map((lead) => (
                        <TableRow key={lead.id}>
                          <TableCell className="truncate font-medium" title={lead.name}>{lead.name}</TableCell>
                          <TableCell className="font-mono text-xs">{lead.phoneE164 ?? "—"}</TableCell>
                          <TableCell className="truncate text-xs" title={lead.email ?? undefined}>{lead.email ?? "—"}</TableCell>
                          <TableCell>
                            <LeadSourceBadge source={lead.source} />
                          </TableCell>
                          <TableCell
                            className="truncate text-xs"
                            title={[lead.campaignName, lead.metaFormName].filter(Boolean).join("\n")}
                          >
                            {lead.campaignName || lead.metaFormName || "—"}
                          </TableCell>
                          <TableCell className="truncate text-xs" suppressHydrationWarning>
                            {new Date(lead.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {preview?.errors.length ? <RowErrors errors={preview.errors.slice(0, 50)} /> : null}
            </section>
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2">
          {result ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : table ? (
            <>
              <Button variant="outline" onClick={reset} disabled={pending}>
                <ArrowLeft />
                Choose another file
              </Button>
              <Button onClick={submit} disabled={pending || !hasContact || !preview?.ready}>
                {pending ? <Loader2 className="animate-spin" /> : <Upload />}
                Import {preview?.ready.toLocaleString()} lead{preview?.ready === 1 ? "" : "s"}
              </Button>
            </>
          ) : (
            <Button onClick={readPasted} disabled={!pasted.trim() || reading}>
              Read pasted rows
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RowErrors({ errors }: { errors: { row: number; message: string }[] }) {
  return (
    <ul className="max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-muted-foreground">
      {errors.map((e) => (
        <li key={e.row}>
          Row {e.row}: {e.message}
        </li>
      ))}
    </ul>
  )
}
