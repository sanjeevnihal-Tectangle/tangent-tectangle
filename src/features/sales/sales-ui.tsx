"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { Badge } from "@/components/ui/badge"
import {
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  type LeadSource,
  type LeadStatus,
} from "@/lib/domain/sales"
import { cn } from "@/lib/utils"

const STATUS_VARIANT: Record<LeadStatus, "info" | "brand" | "warning" | "success" | "muted"> = {
  new: "info",
  contacted: "brand",
  follow_up: "warning",
  interested: "brand",
  demo_scheduled: "info",
  won: "success",
  lost: "muted",
}

export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  return (
    <Badge variant={STATUS_VARIANT[status]} className={className}>
      {LEAD_STATUS_LABELS[status]}
    </Badge>
  )
}

export function LeadSourceBadge({ source }: { source: LeadSource }) {
  return (
    <Badge variant="outline" className="font-normal">
      {LEAD_SOURCE_LABELS[source]}
    </Badge>
  )
}

const dateTime = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
})
const dateOnly = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" })

/** Formats in the viewer's timezone; the server render may differ, so hydration warnings are suppressed. */
export function LocalTime({
  iso,
  dateOnly: onlyDate = false,
  className,
}: {
  iso: string | null
  dateOnly?: boolean
  className?: string
}) {
  if (!iso) return <span className={className}>—</span>
  const date = new Date(iso)
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {onlyDate ? dateOnly.format(date) : dateTime.format(date)}
    </time>
  )
}

/** `datetime-local` input value (local time) ↔ ISO. */
export function toLocalInputValue(iso: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  const pad = (n: number) => n.toString().padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fromLocalInputValue(value: string): string | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Overview / Leads switcher shown under the page header. */
export function SalesTabs({ orgSlug }: { orgSlug: string }) {
  const pathname = usePathname()
  const base = `/w/${orgSlug}/sales`
  const tabs = [
    { href: base, label: "Pipeline overview", active: pathname === base },
    { href: `${base}/leads`, label: "Leads", active: pathname.startsWith(`${base}/leads`) },
    { href: `${base}/templates`, label: "WhatsApp templates", active: pathname.startsWith(`${base}/templates`) },
  ]
  return (
    <nav className="flex gap-1 border-b" aria-label="Sales sections">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          prefetch={false}
          aria-current={tab.active ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
            tab.active
              ? "border-brand text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
