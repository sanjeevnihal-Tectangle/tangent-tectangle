"use client"

import { ImageIcon, Link2, Loader2, Upload, X } from "lucide-react"
import { useRef, useState, useTransition } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkspace } from "@/components/workspace/workspace-provider"
import { uploadSalesTemplateImageAction } from "@/features/sales/actions"
import type { MessageTemplate } from "@/lib/domain/messaging"
import {
  assetIdFromRef,
  EMPTY_VARIABLE_MARKER,
  SALES_VARIABLE_OPTIONS,
  WHATSAPP_HEADER_IMAGE_MAX_BYTES,
  WHATSAPP_HEADER_IMAGE_TYPES,
} from "@/lib/sales/sales-templates"

/** Choose what fills each {{variable}} of a WhatsApp template, per lead. */
export function TemplateVariablesEditor({
  placeholders,
  mapping,
  onChange,
}: {
  placeholders: string[]
  mapping: Record<string, string>
  onChange: (mapping: Record<string, string>) => void
}) {
  if (placeholders.length === 0) return null
  return (
    <div className="space-y-2">
      <Label>Fill the variables from each lead</Label>
      {placeholders.map((p) => {
        const value = mapping[p] ?? ""
        const isLiteral = value.startsWith("literal:")
        const selectValue = isLiteral ? "__literal" : value
        // A saved mapping may point at a lead-form answer that isn't in the standard list.
        const custom =
          selectValue && !SALES_VARIABLE_OPTIONS.some((o) => o.value === selectValue)
            ? { value: selectValue, label: `Lead detail “${selectValue.replace(/^attr:/, "")}”` }
            : null
        return (
          <div key={p} className="grid grid-cols-[minmax(4.5rem,auto)_1fr] items-center gap-2 sm:grid-cols-[minmax(4.5rem,auto)_13rem_1fr]">
            <code className="font-mono text-xs break-all text-muted-foreground">{`{{${p}}}`}</code>
            <Select
              value={selectValue}
              onValueChange={(v) => onChange({ ...mapping, [p]: v === "__literal" ? "literal:" : v })}
            >
              <SelectTrigger className="w-full" aria-label={`Value for {{${p}}}`}>
                <SelectValue placeholder="Choose a field" />
              </SelectTrigger>
              <SelectContent>
                {custom ? <SelectItem value={custom.value}>{custom.label}</SelectItem> : null}
                {SALES_VARIABLE_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isLiteral ? (
              <Input
                className="col-span-2 sm:col-span-1"
                value={value.slice(8)}
                placeholder="Same text for every lead"
                aria-label={`Fixed text for {{${p}}}`}
                onChange={(e) => onChange({ ...mapping, [p]: `literal:${e.target.value}` })}
              />
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** WhatsApp-style bubble for a rendered message, with its header image when there is one. */
export function WhatsappPreview({
  text,
  footer,
  imageUrl,
  mediaHint,
}: {
  text: string
  footer?: string | null
  imageUrl?: string | null
  /** Shown in place of the media when the template has a media header but none is set. */
  mediaHint?: string | null
}) {
  const parts = text.split(EMPTY_VARIABLE_MARKER)
  return (
    <div className="max-w-md overflow-hidden rounded-lg rounded-tl-none bg-success-subtle/60 text-sm">
      {imageUrl ? (
        // Signed or external URL: plain img (next/image would need every host allow-listed).
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="Header image" className="max-h-64 w-full object-cover" />
      ) : mediaHint ? (
        <div className="flex h-28 items-center justify-center gap-2 bg-muted/60 text-xs text-muted-foreground">
          <ImageIcon className="size-4" />
          {mediaHint}
        </div>
      ) : null}
      <div className="p-3">
        <p className="whitespace-pre-wrap">
          {parts.map((part, i) => (
            <span key={i}>
              {part}
              {i < parts.length - 1 ? (
                <span className="rounded bg-warning-subtle px-1 text-warning" title="This variable is empty for this lead">
                  empty
                </span>
              ) : null}
            </span>
          ))}
        </p>
        {footer ? <p className="mt-1 text-xs text-muted-foreground">{footer}</p> : null}
      </div>
    </div>
  )
}

/**
 * The image (or video/document link) sent as a template's header. Images can be
 * uploaded (stored in the Asset Library) or linked; video/document need a public link.
 */
export function HeaderMediaField({
  format,
  value,
  previewUrl,
  onChange,
  canUpload,
  required,
}: {
  format: MessageTemplate["bodyComponents"]["headerFormat"] | "UNKNOWN"
  value: string
  /** URL to show for the current value (signed URL for an uploaded image). */
  previewUrl: string | null
  onChange: (value: string, previewUrl: string | null) => void
  canUpload: boolean
  required: boolean
}) {
  const { workspace } = useWorkspace()
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploading, startUpload] = useTransition()
  const isAsset = Boolean(assetIdFromRef(value))
  const [linkMode, setLinkMode] = useState(Boolean(value) && !isAsset)
  const isImage = format === "IMAGE" || format === "UNKNOWN"
  const noun = format === "VIDEO" ? "video" : format === "DOCUMENT" ? "document" : "image"

  function upload(file: File) {
    if (!(WHATSAPP_HEADER_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      toast.error("WhatsApp header images must be JPG or PNG.")
      return
    }
    if (file.size > WHATSAPP_HEADER_IMAGE_MAX_BYTES) {
      toast.error("WhatsApp header images can be at most 5 MB.")
      return
    }
    startUpload(async () => {
      const form = new FormData()
      form.set("file", file)
      const result = await uploadSalesTemplateImageAction(workspace.slug, form)
      if (fileInput.current) fileInput.current.value = ""
      if (!result.ok) return void toast.error(result.error)
      setLinkMode(false)
      onChange(result.data.ref, result.data.url)
      toast.success("Image uploaded")
    })
  }

  return (
    <div className="space-y-2">
      <Label>
        Header {noun}
        {format === "UNKNOWN" ? (
          <span className="font-normal text-muted-foreground"> — only if this template has an image header on Meta</span>
        ) : required ? null : (
          <span className="font-normal text-muted-foreground"> — optional, replaces the sample image approved with the template</span>
        )}
      </Label>
      {value && !linkMode ? (
        <div className="flex items-center gap-3 rounded-md border p-2">
          {previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt="" className="size-14 rounded object-cover" />
          ) : (
            <div className="flex size-14 items-center justify-center rounded bg-muted">
              <ImageIcon className="size-5 text-muted-foreground" />
            </div>
          )}
          <p className="min-w-0 flex-1 truncate text-sm">{isAsset ? "Uploaded to Asset Library" : value}</p>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange("", null)} aria-label={`Remove header ${noun}`}>
            <X />
            Remove
          </Button>
        </div>
      ) : null}
      {linkMode || !isImage ? (
        <Input
          value={isAsset ? "" : value}
          placeholder={`https://… public link to the ${noun}`}
          onChange={(e) => onChange(e.target.value, e.target.value || null)}
        />
      ) : null}
      {isImage ? (
        <div className="flex flex-wrap items-center gap-2">
          {canUpload ? (
            <>
              <input
                ref={fileInput}
                type="file"
                accept={WHATSAPP_HEADER_IMAGE_TYPES.join(",")}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) upload(file)
                }}
              />
              <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => fileInput.current?.click()}>
                {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
                {value ? "Replace image" : "Upload image"}
              </Button>
            </>
          ) : null}
          <Button type="button" size="sm" variant="ghost" onClick={() => setLinkMode((v) => !v)}>
            <Link2 />
            {linkMode ? "Hide link" : "Use a link instead"}
          </Button>
          <span className="text-xs text-muted-foreground">JPG or PNG, up to 5 MB.</span>
        </div>
      ) : null}
    </div>
  )
}
