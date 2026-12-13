// People who may sign Customer Certificates. A certificate stores the id;
// the PDF prints the name, designation and (when on file) the signature image
// from lib/branding/assets. Add a person here to offer them in every form.
export const signatories = {
  "ankit-khattar": {
    name: "Ankit Khattar",
    designation: "Engineering Head",
    signatureFile: "signature-ankit-khattar.png",
  },
  "jaydip-pala": {
    name: "Jaydip Pala",
    designation: "Director of Quality",
    // Signature image pending: the PDF leaves the signing space blank.
    signatureFile: undefined,
  },
  "shivam-pansara": {
    name: "Shivam Pansara",
    designation: "Director",
    // Signature image pending: the PDF leaves the signing space blank.
    signatureFile: undefined,
  },
} as const satisfies Record<
  string,
  { name: string; designation: string; signatureFile?: string }
>

export type SignatoryId = keyof typeof signatories
export type Signatory = (typeof signatories)[SignatoryId]

export function isSignatoryId(value: string): value is SignatoryId {
  return Object.hasOwn(signatories, value)
}

export const signatoryOptions = Object.entries(signatories).map(([id, person]) => ({
  value: id,
  label: `${person.name} (${person.designation})`,
}))
