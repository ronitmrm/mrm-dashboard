# Design BOM, Drawing, and ECN lifecycle contract

## Public seams

Repository commands are authoritative; UI state is advisory.

- Initial Design: save structured draft -> complete structured BOM -> complete
  required drawings -> release revision `00`.
- Released dossier: read-only Product Portfolio detail.
- Later Design: ECN draft -> authorized Design decision -> release or return to
  Design.
- Cost impact: released Design -> Product Parameter Costing -> Customer Product
  Parameter Costing -> close ECN.
- Files: authenticated viewer -> inline preview -> explicit original download.

## Direct Portfolio entry

Direct Portfolio registration uses `/commercial/products/new` and
`portfolio-entry.ts`, protected by the existing Design-save capability. It
creates canonical internal Products and BOM links atomically, with an audit
event, and reuses the internal UID allocator shared with order conversion.
Duplicate UIDs are rejected. Registration creates no enquiry, customer, quote,
Design task, drawing release or approval evidence.

Direct entries expose `/commercial/products/[uid]/costing` to Product Costing
readers; writes still require Product Costing update permission. The shared
costing form submits the selected Portfolio UID, and the repository verifies
its source, identity and organization. This mode saves product parameters and
`portfolioCostingStatus` without advancing Design/Customer Costing. Normal
enquiry costing continues to advance its existing Design task. Design-only
Portfolio views do not expose cost values.

## Quote customer drawings

`DesignTaskEditor` owns a separate Customer Drawings tab. The existing design
save action uploads multiple files under independent `customer_drawing_<uuid>`
purposes; `saveDesign` validates selected file IDs against available attachments
owned by the same task and saves `source_payload.customerDrawingFileIds` in its
transaction. Draft saves preserve that selection when the field is omitted.

`quote-drawings.ts` resolves explicit selections first, otherwise the latest
approved portfolio drawing. It never substitutes an older revision when the
latest approved file is unavailable. An unavailable explicit selection is
omitted without substituting another drawing. Quote issuance captures file IDs
per part in `quotation_versions.lines_snapshot`; historical reads use those IDs.
Legacy quote backfills deliberately do not resolve current drawings.

Quotation parts display a Drawings column with per-file view and direct download
links. The header's Download All Drawings action returns a ZIP grouped by line,
with unique safe filenames. Sales links open the quotation rather than a separate
drawing page; old drawing-page URLs redirect to the quotation. File and ZIP routes
require quote read access and enforce the originating salesperson scope. Downloads
recheck availability and omit missing files; temporary storage failures surface
as errors rather than silently producing an incomplete archive. Working files are
never implicitly exposed to Sales.

## Statuses

Initial Design uses `In Progress`, `Drawings Pending`, and `Design Complete`.
ECN uses `Pending Design`, `Pending Design Approval`, `Pending Product Costing`,
`Pending Customer Costing`, and `Completed`. A rejected decision is retained as
evidence and returns the active ECN to `Pending Design`.

Product Design and Drawing revisions use `Draft`, `Released`, `Superseded`, or
`Rejected`. Only a `Released` row can be current.

A Legacy Drawing Baseline is inserted as a non-current `Draft` with Required
drawing metadata and no file. Master List of Drawings labels it `Pending Drawing
Upload`. Attaching the UID-matched file promotes that same row to current
`Released` and aligns the current Product Design/BOM revision to its stored
revision number; its revision and effective date never change during upload.

## Database invariants

- A Product has at most one current released Product Design revision.
- A Product/part has at most one current released Drawing revision.
- Revision numbers are monotonically increasing per Product. Drawing display
  revisions are two digits (`00`, `01`, ...).
- Released/Superseded revision evidence is immutable.
- Pricing writes never change the dossier's selected processes.
- A process price can change only when that process is selected in the current
  released dossier.
- An authorized Design decision is required before an ECN draft is published.
- A cost-impacting ECN cannot close until Product and all affected Customer
  costing work is complete.

## Authorization

- Design users may create/save drafts and submit them for review.
- Engineering approval/rejection requires the narrow ECN approval capability.
  It may be assigned directly to a staff account or inherited from an occupied
  Approved Post through Access Administration. Department and designation names
  never grant authority.
- Rejection requires remarks.
- Portfolio, Master List of Drawings, attachment preview, and download remain
  authenticated reads.
