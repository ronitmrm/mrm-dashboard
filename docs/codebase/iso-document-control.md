# Document control implementation

Domain contract: [Document Templates](../glossary/branding.md).
`branding.documents` and `branding.revisions` own authoring, control metadata,
approval, release, revision history and immutable PDF bytes.

- Document Control is a tab on `/branding/[type]/[id]`. It retains the responsible
  role required for submission, classification, content access and record metadata.
- Shared actions live in `app/branding/document-control-actions.ts`; authorization
  and PDF access live in `lib/branding/document-control.ts`.
- `iso.documents.manage` makes and submits; `iso.documents.approve` approves every
  department's documents, which releases them. Migration 0292 retires
  `iso.documents.release` and attaches the `document-maker` and `document-approver`
  roles to the Design & Engineering HOD and Manager posts.
- Document Requests (`/iso-document/document-requests`, `quality.document_requests`,
  migration 0293): anyone holding an HOD post requests for that department; no
  permission key. Makers and approvers see every request. Make Document opens the
  upload form with `?request=`; the first save links the document in the same
  transaction, and the request status is then read from the document. A revision
  request (migration 0295) keeps `revises_document_id`; its status follows the
  revision made for it (`made_revision`).
- Published registers and PDF previews keep their existing content-access checks.
- SOPs, Policies, Work Instructions and Controlled Documents are uploaded PDFs
  (`isUploadedDocumentType`); only Notices are written in the app. The PDF engine
  still previews older drafts that were written in the app.
- Document Templates has two menu entries: Controlled Documents (one form and one
  list for all uploaded types; every uploaded `/branding/[type]` shows that page) and Notices.
- An uploaded document gets its number at the first Save Draft: the typed number,
  or the next free `document_control.counters` value (starting at
  `firstAutomaticDocumentSequence`; lower numbers predate the app). The number and
  starting revision can be corrected until first release. Notices are numbered at
  approval. A change reason is asked only once a release exists.
- Departments come from active `recruitment.departments`. Existing numbers,
  issued PDF bytes and append-only audit history remain unchanged.

On 2026-10-13, Pending Actions, SIPOC, Customer Satisfaction, Risk-Based Thinking,
Interested Parties, Management Review, PEST, SWOT and Master Document List were
retired. Their routes, forms, actions, exports, repositories, permission definitions
and customer-satisfaction upload intent are removed. Migration 0223 removes their
permission grants; historical migrations and saved business records remain.
The root storage cleanup removes only their browser table settings. These modules
have no persistent server cache or background jobs to flush.

## Customer Certificates

Each certificate kind is its own ISO Documents submodule: **PFAS Declarations**
(`/iso-document/pfas-declarations`) and **Certificates of Conformance**
(`/iso-document/certificates-of-conformance`). All kinds share one table,
`quality.customer_certificates` (migration 0267), which keeps every issued PDF's
bytes. Rows are insert-only; a correction is a new certificate made from a blank
form (there is no copy/Create Similar). Numbers are per kind (`COC-0001`,
`PFAS-0001`), allocated on create.

- `lib/customer-certificates/definitions.ts`: one definition per kind gives its
  menu label, register href, form fields and validation.
- Each kind's `formNumber` (`appFormNumbers`) and `formRevision` identify its format.
  Both are printed, and `form_revision` is stored on each certificate (null before
  0291). The format's Controlled Document entry holds the approved sample PDF for
  each revision; raise `formRevision` with the layout change after that release.
- `components/customer-certificates/certificate-pages.tsx`: register and "new"
  pages shared by every kind's route folder.
- `lib/customer-certificates/render.ts`: per-kind register summary + PDF renderer.
- `lib/customer-certificates/pdf-frame.ts`: shared one-page PDFKit frame (brand
  header, sign-off block, authorized-signatory stamp, footer).
- `lib/customer-certificates/master-options.ts`: options and server-side checks
  for master-backed fields (Customer Master, Material Grade Master).
- `lib/customer-certificates/signatories.ts`: people offered by the "Signed By"
  picker and their signature images in `lib/branding/assets`.
- Permissions: `iso.customer_certificates.read` / `.write`.
