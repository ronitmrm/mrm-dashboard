import type {
  CustomerCertificateKind,
  CustomerCertificateValues,
} from "@workspace/db"
import {
  brandingPictureMaxLength,
  revisionLabel,
} from "@workspace/db/branding-domain"
import { appFormNumbers } from "@workspace/db/document-control-domain"

import { isSignatoryId } from "./signatories"

// One definition per certificate kind drives its ISO Documents submodule
// (menu entry + register), the entry form and validation. PDFs are wired in
// ./render.ts.
export type CertificateField = {
  key: string
  label: string
  /**
   * "signatory": picker over ./signatories.ts; the value is the person's id.
   * "customer" / "materialGrade": picker over that master; the value is the name.
   */
  type?: "text" | "textarea" | "date" | "number" | "photo" | "signatory" | MasterFieldType
  required?: boolean
  defaultValue?: string
  /** Date fields: start with today's date. */
  today?: true
  placeholder?: string
  help?: string
}

/** Field types whose options come from a master, and that master's name. */
export const masterFieldSources = {
  customer: "Customer Master",
  materialGrade: "Material Grade Master",
} as const
export type MasterFieldType = keyof typeof masterFieldSources

export type CertificateSection = {
  title: string
  description?: string
  fields: readonly CertificateField[]
}

type CertificateDefinition = {
  kind: CustomerCertificateKind
  title: string
  /** ISO Documents submodule: menu label and register page. */
  registerTitle: string
  href: `/iso-document/${string}`
  /** Form number printed on the PDF (ISO document control). */
  formNumber: string
  /**
   * Revision of this format, printed beside the form number. Raise it together
   * with the layout, once that revision is released in Controlled Documents.
   */
  formRevision: number
  sections: readonly CertificateSection[]
}

type FieldKey<T extends CertificateDefinition> =
  T["sections"][number]["fields"][number]["key"]
export type CertificateValues<T extends CertificateDefinition> = Record<
  FieldKey<T>,
  string
>

function defineCertificate<const T extends CertificateDefinition>(definition: T) {
  return definition
}

export const cocCertificate = defineCertificate({
  kind: "coc",
  title: "Certificate of Conformance",
  registerTitle: "Certificates of Conformance",
  href: "/iso-document/certificates-of-conformance",
  formNumber: appFormNumbers.coc,
  formRevision: 0,
  sections: [
    {
      title: "Product Specification",
      description: "Product details. Size fields convert to inches/pounds on the PDF.",
      fields: [
        { key: "productPhoto", label: "Product Photo", type: "photo" },
        { key: "partDescription", label: "Part Description", required: true, placeholder: "1/4 MIPXFIP FG STREET ELBOW" },
        { key: "partNumber", label: "Part Number", required: true, placeholder: "28166" },
        { key: "drawingNumber", label: "Drawing Number", placeholder: "M36" },
        { key: "productMaterial", label: "Product Material", defaultValue: "Brass" },
        { key: "productGrade", label: "Product Grade", type: "materialGrade", required: true },
        { key: "brand", label: "Brand", placeholder: "Midland Metal" },
        { key: "totalLengthMm", label: "A (Total Length) in mm", type: "number", placeholder: "31.25" },
        { key: "widthMm", label: "Width in mm", type: "number", placeholder: "20", help: "Optional. Printed only when filled in." },
        { key: "connection", label: "Connection", placeholder: "Male Nptf X Female Nptf" },
        { key: "threadSize", label: "Thread Size", placeholder: "1/4-18 NPTF x 1/4-18 NPTF" },
        { key: "weightGrams", label: "Weight in grams", type: "number", placeholder: "35" },
        { key: "hexMm", label: "Hex in mm", type: "number", placeholder: "18.5" },
        { key: "pressurePsi", label: "Pressure Rating in psi", type: "number", defaultValue: "1000" },
        { key: "typicalApplication", label: "Typical Application", defaultValue: "Hardware & Sanitary; Plumbing" },
        { key: "vibration", label: "Vibration", defaultValue: "NA" },
        { key: "temperatureMinC", label: "Lowest Temperature in °C", type: "number", defaultValue: "-54" },
        { key: "temperatureMaxC", label: "Highest Temperature in °C", type: "number", defaultValue: "121" },
        { key: "application", label: "Application", defaultValue: "Hardware & Sanitary; Plumbing" },
      ],
    },
    {
      title: "Supplier And Product Lot Details",
      fields: [
        { key: "customerName", label: "Customer", type: "customer", required: true, help: "Printed in the declaration: \"as a supplier to …\"." },
        { key: "supplierName", label: "Supplier Name", defaultValue: "Mayank Raw Mint Pvt. Ltd." },
        { key: "supplierNumber", label: "Supplier Number", defaultValue: "NA" },
        { key: "poNumber", label: "Purchase Order", required: true, placeholder: "6083367" },
        { key: "poDate", label: "Purchase Order Date", type: "date" },
        { key: "quantity", label: "Quantity", type: "number", required: true, placeholder: "4800" },
        { key: "lotNumber", label: "Lot/Heat Number", required: true, placeholder: "BE-383" },
      ],
    },
    {
      title: "Product Requirement And Evidence Details",
      fields: [
        { key: "qualitySystemStandard", label: "Quality System Standard", defaultValue: "ISO 9001:2015 Certified" },
        { key: "materialStandard", label: "Material Standard", defaultValue: "ASTM B124/B124M" },
        { key: "threadStandard", label: "Thread Standard", defaultValue: "American Standard Taper Pipe Threads" },
        { key: "dimensionRequirement", label: "Dimension Requirement", defaultValue: "As Per Customer Catalog" },
      ],
    },
    {
      title: "Sign-Off",
      description: "The signature on file for the chosen person is printed above their name.",
      fields: [
        { key: "signatory", label: "Signed By", type: "signatory", required: true, defaultValue: "ankit-khattar" },
        { key: "completionDate", label: "Completion Date", type: "date", required: true, today: true },
      ],
    },
  ],
})

export const pfasCertificate = defineCertificate({
  kind: "pfas",
  title: "PFAS-Free Declaration",
  registerTitle: "PFAS Declarations",
  href: "/iso-document/pfas-declarations",
  formNumber: appFormNumbers.pfas,
  formRevision: 0,
  sections: [
    {
      title: "Part And Order Details",
      fields: [
        { key: "partNumber", label: "Part Number", required: true, placeholder: "30270" },
        { key: "partDescription", label: "Part Description", placeholder: "1/4 MIPXFIP FG STREET ELBOW" },
        { key: "customerName", label: "Customer", type: "customer" },
        { key: "poNumber", label: "Purchase Order", required: true, placeholder: "6082892" },
      ],
    },
    {
      title: "Sign-Off",
      description: "The declaration wording is fixed. The signature on file for the chosen person is printed above their name.",
      fields: [
        { key: "signatory", label: "Signed By", type: "signatory", required: true, defaultValue: "ankit-khattar" },
        { key: "declarationDate", label: "Declaration Date", type: "date", required: true, today: true },
      ],
    },
  ],
})

export const customerCertificateDefinitions = {
  coc: cocCertificate,
  pfas: pfasCertificate,
} satisfies Partial<Record<CustomerCertificateKind, CertificateDefinition>>

export type DefinedCertificateKind = keyof typeof customerCertificateDefinitions

export function certificateDefinition(kind: string) {
  return Object.hasOwn(customerCertificateDefinitions, kind)
    ? customerCertificateDefinitions[kind as DefinedCertificateKind]
    : undefined
}

export function formReference(
  definition: Pick<CertificateDefinition, "formNumber" | "formRevision">
) {
  return `${definition.formNumber} Rev ${revisionLabel(definition.formRevision)}`
}

export function fieldsOf(definition: CertificateDefinition) {
  return definition.sections.flatMap((section) => section.fields)
}

/** Blank form: defaults, with today's date where asked. */
export function initialCertificateValues(definition: CertificateDefinition, today: string) {
  return Object.fromEntries(
    fieldsOf(definition).map((field) => [
      field.key,
      field.today ? today : (field.defaultValue ?? ""),
    ])
  )
}

const maxLength = { text: 200, textarea: 1000, date: 10, number: 20, signatory: 64, customer: 200, materialGrade: 200 } as const

/** Server-side check of browser input. Returns trimmed values for known fields only. */
export function normalizeCertificateValues<T extends CertificateDefinition>(
  definition: T,
  input: unknown
): CertificateValues<T> {
  const raw =
    input && typeof input === "object" ? (input as Record<string, unknown>) : {}
  const values: CustomerCertificateValues = {}
  for (const field of fieldsOf(definition)) {
    const type = field.type ?? "text"
    const entry = raw[field.key]
    const value = typeof entry === "string" ? entry.trim() : ""
    if (field.required && !value) throw new Error(`${field.label} is required.`)
    if (type === "photo") {
      if (
        value &&
        (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value) ||
          value.length > brandingPictureMaxLength)
      )
        throw new Error(`${field.label} must be a JPG, PNG or WebP picture.`)
    } else if (type === "signatory" && value && !isSignatoryId(value)) {
      throw new Error(`${field.label} must be chosen from the list.`)
    } else if (value.length > maxLength[type]) {
      throw new Error(`${field.label} is too long.`)
    } else if (type === "number" && value && !Number.isFinite(Number(value))) {
      throw new Error(`${field.label} must be a number.`)
    } else if (type === "date" && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error(`${field.label} must be a date.`)
    }
    values[field.key] = value
  }
  return values as CertificateValues<T>
}
