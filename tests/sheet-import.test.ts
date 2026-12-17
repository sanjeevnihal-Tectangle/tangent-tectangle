import { deflateRawSync } from "node:zlib"

import { describe, expect, it } from "vitest"

import { buildLeadsFromTable, detectColumnMapping, parseSheetDate } from "@/lib/sales/intake"
import {
  decodeText,
  parseDelimited,
  parseSheetText,
  readSheetFile,
  SheetImportError,
} from "@/lib/sales/sheet-import"

const NOW = "2026-12-16T10:00:00.000Z"

const META_HEADERS = [
  "id", "created_time", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name",
  "form_id", "form_name", "is_organic", "platform", "what_service_are_you_looking_for?", "full_name",
  "email", "phone_number",
]

/** Shaped like the "XML Spreadsheet" .xls that Meta Leads Center downloads. */
function metaSpreadsheetXml(): string {
  const cell = (v: string, type = "String") => `<Cell ss:StyleID="s25"><Data ss:Type="${type}">${v}</Data></Cell>`
  const row = (cells: string[]) => `<Row>${cells.join("")}</Row>`
  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles><Style ss:ID="s25"/></Styles>
 <Worksheet ss:Name="Leads">
  <Table>
   ${row(META_HEADERS.map((h) => cell(h)))}
   ${row([
     cell("l:1185392276690937"), cell("2026-12-13T01:14:45.000", "DateTime"), cell("ag:120212"), cell("Reel – Diwali"),
     cell("as:1"), cell("Adset"), cell("c:120210"), cell("Diwali &amp; Year End"), cell("f:9001"), cell("Growth form"),
     cell("false"), cell("ig"), cell("Social media"), cell("Ravi Kumar"), cell("ravi@example.com"), cell("p:+919113625908"),
   ])}
   ${row([
     cell("l:1185392276690938"), cell("2026-12-12T18:02:11.000", "DateTime"), cell("ag:120212"), cell("Reel – Diwali"),
     cell("as:1"), cell("Adset"), cell("c:120210"), cell("Diwali &amp; Year End"), cell("f:9001"), cell("Growth form"),
     cell("false"), cell("fb"), cell("Ads"), cell("<html:B>Meera</html:B> S"), cell(""), cell("8999706559", "Number"),
   ])}
  </Table>
 </Worksheet>
</Workbook>`
}

/** Build a tiny .xlsx in memory (one stored and one deflated entry). */
function buildXlsx(rows: (string | number)[][]): Uint8Array {
  const strings: string[] = []
  const sheetRows = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${String.fromCharCode(65 + c)}${r + 1}`
          if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`
          strings.push(value)
          return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`
        })
        .join("")
      return `<row r="${r + 1}">${cells}</row>`
    })
    .join("")
  const files: [string, string, boolean][] = [
    ["xl/workbook.xml", `<workbook><sheets><sheet name="Leads" sheetId="1" r:id="rId1"/></sheets></workbook>`, false],
    ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`, false],
    ["xl/sharedStrings.xml", `<sst>${strings.map((s) => `<si><t>${s.replace(/&/g, "&amp;")}</t></si>`).join("")}</sst>`, true],
    ["xl/worksheets/sheet1.xml", `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`, true],
  ]
  const chunks: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, content, deflate] of files) {
    const raw = Buffer.from(content, "utf8")
    const data = deflate ? deflateRawSync(raw) : raw
    const nameBytes = Buffer.from(name, "utf8")
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(deflate ? 8 : 0, 10)
    dir.writeUInt32LE(data.length, 20)
    dir.writeUInt32LE(raw.length, 24)
    dir.writeUInt16LE(nameBytes.length, 28)
    dir.writeUInt32LE(offset, 42)
    chunks.push(local, nameBytes, data)
    central.push(dir, nameBytes)
    offset += local.length + nameBytes.length + data.length
  }
  const centralBytes = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...chunks, centralBytes, end]))
}

describe("sheet parsing", () => {
  it("handles quotes, embedded newlines and delimiter detection", () => {
    expect(parseDelimited('a,b\n"x, y","line1\nline2"\n')).toEqual([["a", "b"], ["x, y", "line1\nline2"]])
    expect(parseDelimited("a\tb\r\n1\t2")).toEqual([["a", "b"], ["1", "2"]])
    expect(parseDelimited("a;b\n1;\"2;3\"")).toEqual([["a", "b"], ["1", "2;3"]])
    expect(parseDelimited('q\n"he said ""hi"""')).toEqual([["q"], ['he said "hi"']])
  })

  it("decodes UTF-16 (Meta's CSV download) and UTF-8 BOM", () => {
    const text = "full_name\tphone_number\nRavi\t+919113625908\n"
    const utf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from(text, "utf16le")])
    expect(decodeText(utf16)).toBe(text)
    expect(decodeText(new Uint8Array(Buffer.from(text, "utf16le")))).toBe(text)
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from("é,x")]))).toBe("é,x")
  })

  it("reads Excel XML Spreadsheet exports", async () => {
    const table = await readSheetFile(new Uint8Array(Buffer.from(metaSpreadsheetXml())))
    expect(table.format).toBe("spreadsheet-xml")
    expect(table.headers).toEqual(META_HEADERS)
    expect(table.rows).toHaveLength(2)
    expect(table.rows[0]![7]).toBe("Diwali & Year End")
    expect(table.rows[1]![13]).toBe("Meera S")
  })

  it("reads .xlsx workbooks", async () => {
    const table = await readSheetFile(
      buildXlsx([
        ["Customer Name", "Mobile No", "Email ID", "Date"],
        ["Asha & Co", 919876543210, "asha@x.io", 46005.5],
      ])
    )
    expect(table.format).toBe("xlsx")
    expect(table.headers).toEqual(["Customer Name", "Mobile No", "Email ID", "Date"])
    expect(table.rows).toEqual([["Asha & Co", "919876543210", "asha@x.io", "46005.5"]])
  })

  it("rejects old binary .xls with a helpful message", async () => {
    await expect(readSheetFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).rejects.toBeInstanceOf(SheetImportError)
  })

  it("skips leading blank rows and drops empty columns", () => {
    const table = parseSheetText("\n\nName,,Phone\nA,,9876543210\n,,\n")
    expect(table.headers).toEqual(["Name", "Phone"])
    expect(table.rows).toEqual([["A", "9876543210"]])
  })
})

describe("column detection", () => {
  it("maps a Meta Leads Center export", () => {
    const mapping = detectColumnMapping(META_HEADERS, [])
    const byHeader = Object.fromEntries(META_HEADERS.map((h, i) => [h, mapping[i]]))
    expect(byHeader).toMatchObject({
      id: "meta_lead_id",
      created_time: "created_at",
      ad_id: "meta_ad_id",
      ad_name: "ad_name",
      adset_id: "ignore",
      campaign_id: "meta_campaign_id",
      campaign_name: "campaign",
      form_id: "meta_form_id",
      form_name: "form_name",
      full_name: "name",
      email: "email",
      phone_number: "phone",
      "what_service_are_you_looking_for?": "extra",
    })
  })

  it("matches loose headers and falls back to the values", () => {
    expect(detectColumnMapping(["Your Name", "WhatsApp No.", "Email ID (official)"], [])).toEqual(["name", "phone", "email"])
    expect(detectColumnMapping(["what_is_your_business_type?", "Business Name", "full_name", "phone"], [])).toEqual([
      "extra",
      "company",
      "name",
      "phone",
    ])
    expect(detectColumnMapping(["Col A", "Col B", "Col C"], [["Asha", "98765 43210", "a@b.co"], ["Ravi", "+91 9113625908", "r@b.co"]])).toEqual([
      "extra",
      "phone",
      "email",
    ])
    // A plain "id" column is not a Meta lead ID outside a Meta export.
    expect(detectColumnMapping(["id", "name", "phone"], [])[0]).toBe("extra")
  })
})

describe("building leads from a sheet", () => {
  it("turns a Meta export into Meta leads", async () => {
    const table = await readSheetFile(new Uint8Array(Buffer.from(metaSpreadsheetXml())))
    const { leads, errors } = buildLeadsFromTable({
      ...table,
      mapping: detectColumnMapping(table.headers, table.rows),
      now: NOW,
    })
    expect(errors).toEqual([])
    expect(leads[0]).toMatchObject({
      name: "Ravi Kumar",
      phoneE164: "+919113625908",
      email: "ravi@example.com",
      source: "meta_lead_ad",
      metaLeadId: "1185392276690937",
      metaFormId: "9001",
      metaFormName: "Growth form",
      metaAdId: "120212",
      metaAdName: "Reel – Diwali",
      metaCampaignId: "120210",
      campaignName: "Diwali & Year End",
      formAnswers: { "what_service_are_you_looking_for": "Social media", platform: "ig" },
    })
    expect(leads[0]!.formAnswers).not.toHaveProperty("adset_id")
    expect(leads[1]).toMatchObject({ name: "Meera S", phoneE164: "+918999706559", email: null })
    expect(new Date(leads[0]!.createdAt).getUTCDate()).toBeGreaterThanOrEqual(12)
  })

  it("honours a chosen source, spreadsheet numbers and bad rows", () => {
    const { leads, errors } = buildLeadsFromTable({
      headers: ["Name", "Phone", "Email"],
      rows: [
        ["Sci", "9.19876543210E+11", ""],
        ["Bad but email", "12", "ok@x.io"],
        ["Nothing", "12", ""],
        ["", "", ""],
      ],
      mapping: ["name", "phone", "email"],
      defaultSource: "campaign",
      now: NOW,
    })
    expect(leads.map((l) => [l.name, l.phoneE164, l.source])).toEqual([
      ["Sci", "+919876543210", "campaign"],
      ["Bad but email", null, "campaign"],
    ])
    expect(leads[1]!.formAnswers).toMatchObject({ phone_raw: "12" })
    expect(errors.map((e) => e.row)).toEqual([4])
  })

  it("parses spreadsheet dates", () => {
    expect(parseSheetDate("2026-12-13T01:14:45+0000")).toBe("2026-12-13T01:14:45.000Z")
    expect(parseSheetDate("46005")).toBe("2025-12-14T00:00:00.000Z")
    expect(parseSheetDate("13/12/2026")).not.toBeNull()
    expect(parseSheetDate("not a date")).toBeNull()
  })
})
