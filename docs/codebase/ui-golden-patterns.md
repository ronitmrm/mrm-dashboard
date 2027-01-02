# Golden UI patterns

> Every screen should feel like part of the same operational system.

This is the mandatory UI contract for `apps/web`. Start at the canonical primitives below; do not copy their markup into feature folders.

## Canonical primitives

| Need                  | Primitive                                        | Source                                          |
| --------------------- | ------------------------------------------------ | ----------------------------------------------- |
| Operational records   | `OperationalTable`                               | `packages/ui/src/components/table.tsx`          |
| KPI or single measure | `MetricCard`                                     | `packages/ui/src/components/card.tsx`           |
| Grouped content       | `SectionCard`                                    | `packages/ui/src/components/card.tsx`           |
| Status label          | `StatusBadge`                                    | `packages/ui/src/components/badge.tsx`          |
| Page identity         | `PageHeader`                                     | `apps/web/components/ui/golden-patterns.tsx`    |
| Page actions          | `ActionToolbar`                                  | `apps/web/components/ui/golden-patterns.tsx`    |
| Form grouping         | `FormSection`, `FormGrid`                        | `apps/web/components/ui/golden-patterns.tsx`    |
| Labelled record facts | `RecordDetails`                                  | `apps/web/components/ui/golden-patterns.tsx`    |
| Empty/loading/error   | `StandardState`                                  | `packages/ui/src/components/standard-state.tsx` |
| Simple overlay        | `StandardDialogContent`, `StandardDrawerContent` | `apps/web/components/ui/golden-patterns.tsx`    |
| Pending/Completed views | `ViewTabs` (Job Card pill style, link per view) | `apps/web/components/ui/golden-patterns.tsx`    |

The authenticated living reference is `/ui-reference`. Check it in light and dark themes and at desktop and narrow widths.

## Selection rules

Master Data and Operational Entry use **Data Entry** for forms and **View Records**
for saved records. Module chooser back links say **Back to Modules**. Keep route
and permission identifiers stable when changing these display labels.

Use `OperationalTable` for comparable records, scanning, filtering, sorting, selection, totals, or spreadsheet-like work. Use `MetricCard` only for one prominent measure with optional comparison, status, icon, or compact chart. Use `SectionCard` for related controls, narrative content, forms, or a table shell. Never use cards as decorative wrappers around every element.

Use `PageHeader` once per dashboard screen. Page identity belongs in the navigation
shell; omit duplicate body title/description banners and decorative header icons.
`PageHeader` retains its title and description for assistive technology, preserves
record-status badges, and places actions in the navigation shell's top-right row.
Pages without badges reserve no body header space. Put primary and
secondary page actions in its `actions` slot. Wrap a separate page-level
`ActionToolbar` in `PageActions` to use the same shell row.
Keep the shell title readable when controls wrap; never squeeze it into an
ellipsis to fit actions. Avoid database-provider labels in the operational header.
Use compact buttons for uploads and group secondary workbook actions in the
shared `Popover` when they would crowd the row. Preserve visible action labels
and accessible names for selectors.
Page-level Excel/CSV downloads and uploads use this shell row, including
`MasterDataViewTabs` and `OperationalWorkspaceTabs`. The shell wraps actions on
narrow screens and measures its height so pinned summaries remain below it.
Outside a shell, actions retain their inline toolbar. Keep card titles and
summary cards. Use `FormSection` to group related fields and `FormGrid` for
responsive field layout.

`ActionToolbar` stays within the available page width and wraps its buttons on
narrow screens. Long tab lists scroll inside a bounded strip; they must not
force the entire page to scroll horizontally.

### Form widths

Keep form panels left-aligned and size them for their controls. Use `SectionCard`
`width="compact"` (28rem) for simple masters, `width="standard"` (42rem) for
passwords and small two-column forms, and `width="wide"` (64rem) for larger
multi-column entry forms. Each shrinks to the available width on mobile.
`FormSection` defaults to `wide` and accepts the same width options.

Use one column in compact panels and at most two in standard panels. Short
standalone controls can use a smaller `max-w-*` wrapper; keep labels and help
with their control. Keep action buttons content-sized and inside the form's
width. Do not stretch a panel merely to fill the page. Tables, editable line
items, permission matrices and mixed record workspaces retain the default
`width="full"`; bound their separate entry forms when appropriate.

Use `MetricSummary` from `apps/web/components/ui/golden-patterns.tsx` for a
left-aligned row of register counts that stays below the navigation header while
the page scrolls (computers only; on touch screens it scrolls away). Cards are 16rem wide; small groups leave unused space to the
right instead of stretching across the page. Rows wrap. Phones show the cards
two per row and let them scroll away with the page.
From 640 px the card area is bounded to 40% of the viewport height so content stays accessible
in short viewports. It composes `MetricCard`, formats
numbers consistently, and requires a visible scope label. Use existing authorized
page data; do not add global reads just to populate cards. Distinguish loaded,
paginated, search-matching and table-filtered records. Count distinct entities
where rows repeat (orders versus order lines, employees versus posts, checklists
versus steps). Do not sum quantities with different units or money in different
currencies. One useful card is enough for a simple master. Forms, navigation-only
screens and individual record dossiers need no artificial totals. Preserve
existing dashboard cards; do not duplicate them. Keep the summary in the same
container as the content it summarizes, rather than a wrapper containing only
the cards. Shared cards use `min-w-0` so wide tables cannot expand their grid or
flex layout, and `overflow-clip` so they do not create a competing scroll
container. `OperationalTable` continues to own scrolling for its rows.

Use shared `TimeInput` for standalone 24-hour hour/minute fields. It displays
a permanent colon between hour and minute segments. Two hour digits move focus
to minutes; each segment selects its value on entry for easy replacement.
It keeps required and 00:00–23:59 validation. Combined date/time inputs
include the `HH:mm` separator.

Use shared `Input` with `type="date"` or `type="datetime-local"` for calendar
entry. It displays and accepts `DD/MM/YYYY` (plus `HH:mm` for date/time), preserves
required/range/step validation, and supplies ISO values to forms and change
handlers. Slashes stay visible in the shared date field; typing two day digits
advances to month, then two month digits advance to year. Deletion keeps the
separators and paste fills the same day/month/year slots. A calendar button
inside the field opens the browser date picker as an alternative to typing.
Format dates with `formatIstDate` / `formatIstDateTime`, or
`formatCalendarDate` for existing calendar-only values. Keep ISO dates and
timestamps in storage and calculation. CSV uploads and downloads use DD-MM-YYYY;
the strict import validator checks calendar days before saving.

## Operational tables

`OperationalTable` owns the shared density, sticky header, scrolling boundary, Excel-style column filters, faceted options, natural sorting, clear-all control, filtered bulk selection, selected-row treatment, and empty/loading/error presentation.

Use `fitViewport` when a register's rows should scroll beneath its heading and
actions without extending the table below the viewport. It measures the table's
document position on layout/viewport changes, keeps at least 12rem for rows on
short screens, and retains the sticky column labels and filters. Reserve space
for content below using `--table-viewport-bottom` in `containerClassName` (default
1.5rem). Stock reserves 6rem for its footer. Other tables keep their existing
height limits.

Use `toolbarStart` for a register heading beside Clear All Filters, above the
table border. Keep the border on `containerClassName` so it encloses only the
scrolling table.

Filters persist in browser storage. Pass a descriptive `filterStorageKey` for important or conditionally mounted tables. Otherwise the table derives a page-scoped key. Keep `filterMode="external"` only when a feature's shared table adapter owns filtering and persistence.

Date column filters use the shared `ExcelColumnFilter` Year → Month → Day
checklist, with whole-year/month selection, partial selection, search and
OK/Cancel. Dates sort chronologically (Oldest to Newest / Newest to Oldest).
Grouping preserves original cell values for filtering and browser persistence;
blank and non-date values remain separately selectable. Form date inputs and
date-range controls retain their existing behavior.

For totals that follow built-in table filters, set `data-row-id` on each data row
and use `onFilteredRowIdsChange` to aggregate the matching source records. Keep
the callback stable and avoid state updates when the ID set is unchanged.

Multi-row selection tables must expose **Select All (matching count)**. Use
the top-left toolbar position above the Select column for the selection action;
keep **Clear All Filters** at the table's top-right edge. Keep these controls
outside the scrolling area so wide or tall tables cannot hide them. Put table
height limits and borders in `OperationalTable.containerClassName`. Do not wrap
an automatically filtered table in another scrolling container. Keep surrounding
card content `min-w-0`. Externally filtered tables must place their toolbar
outside the scrolling container, with Clear All Filters last at the right edge. Use
`filteredSelection.checkboxName` for native row checkboxes and provide
`filteredSelection.onSelect` when React owns their selection state. Disabled
and filtered-out rows are excluded. External filter adapters must select from
the complete filtered dataset, including rows on other pages. Single-record
pickers and editable boolean fields are not bulk row selection.

Express cell meaning with semantic state data and `StatusBadge`; do not hard-code palette utility classes. Totals belong in `TableFooter`. Put inputs inside cells only for genuine spreadsheet workflows.

## Semantic tones

The only state tones are:

- `neutral`
- `information`
- `positive`
- `warning`
- `danger`
- `inactive`
- `brand`
- `accent`

Use these names through typed component props. `StatusBadge` accepts an explicit `tone` or infers the approved tone from its `value`. The shared CSS tokens define light and dark appearances. Red/danger is reserved for destructive actions, errors, overdue work, or critical conditions. Green/positive means success or healthy state. Yellow/warning means attention. Blue/information is informational. Grey/inactive means disabled, archived, or unavailable. Brand and accent are structural emphasis, not business status.

Never introduce raw red, amber, emerald, sky, or slate classes for application state. Add or revise a semantic token centrally when a new meaning is truly required.

`MetricCard` requires an explicit `tone`; `MetricSummary` items inherit that
requirement. Missing tones must fail type checking rather than silently create
white cards. Use information/brand/accent for ordinary totals, warning for
pending attention, positive for successful/approved outcomes, and inactive for
closed/inactive outcomes. Neutral remains an intentional choice, not a default
for top-of-page summaries. Preserve explicit status tones in shared wrappers;
general tracking totals may use a documented information fallback. Never cycle
warning, danger or positive colours by card position.

Use the typed `MetricCard` `action` slot for a compact secondary operation such
as **Add to My Dashboard**. Keep the metric itself readable and non-clickable;
the action must have an accessible name and visible keyboard focus.

HR overview cards appear above Job Posts and other overview-backed panels.
They describe all HR records, not the rows visible after Job Posts table filters;
keep that scope visible and let the row wrap at narrow widths. Job workspace
cards describe only the selected job. Shared card colours, typography and
surfaces remain owned by `packages/ui/src/components/card.tsx` in both themes.

## States and accessibility

Use `StandardState` for empty, loading, and error states. Give recovery actions to error states when available. Loading content announces with `role="status"`; errors use `role="alert"`.

Manual master creation forms use `MasterEntryForm` from
`apps/web/components/master-entry-form.tsx` with `withMasterSaveFeedback` on the
server action. Duplicate saves show `StandardState`, preserve entered values,
and disable resubmission while pending. Existing redirect-based HR forms and
dashboard API forms retain their own feedback paths.

CSV and workbook imports use the shared upload controls in
`apps/web/components/master-data-csv-import-button.tsx` or
`PendingRetainedUploadForm`. Expected validation failures return `{ error }`
through `withCsvImportFeedback`; the control shows that actionable message in an
adjacent error `StandardState` and keeps the selected file available for
correction or retry. Next.js navigation errors must still be rethrown.
Successful CSV imports must show an adjacent, politely announced success message.
The shared upload buttons provide a default; retain more specific confirmations
where supplied. Clear the previous success when another upload starts, and never
show success for a failed import or an unconfirmed preview. Redirecting import
flows must show confirmation on the destination screen.

Preserve keyboard operation, visible focus, labelled controls, sufficient contrast, and touch-friendly controls. On touch screens (`pointer: coarse`), form fields, drop-downs and standard buttons grow to 44 px, compact buttons and table filters to 40 px, tick boxes to 24 px, table links get a taller tap area, and text fields use 16 px text so iPhones do not zoom; mouse and trackpad screens keep the compact sizes; tabs grow the same way. Tables remain horizontally scrollable at narrow widths, and the heading row stays frozen while rows scroll. On phones and tablets (below 1024 px, or a touch screen up to 1366 px wide, so also a tablet held sideways) table headings and stacked cell details (a direct `div` child that is not `flex`) wrap, details cap at 18rem, and the first column stays frozen while the table scrolls sideways (skipped when it is a checkbox column). Cards use 16 px padding on phones. Below 640 px (phones) every `OperationalTable` with 5+ single-row header columns shows each row as a card: cells are labelled from their column heading (`data-label`), the first detail (after any tick box) is the title, actions, links and dropdowns take the full width, and the heading row becomes a swipeable strip of filter buttons; cards scroll with the page (no inner scroll box or pinned heading); each card shows its title and first 5 details with an "All details" toggle (action cells always stay visible), cards load 25 at a time with a full-width "Show more (N left)" button while filters still search every row; row clicks and controls are unchanged, and tables with 4 or fewer columns stay as tables. A register that needs a hand-picked phone layout may instead switch to `RecordCardList` / `RecordCard` (`useIsPhone`): the row's key details as a card, tapping it opens the row's existing detail view, its action button stays on the card, and cards load 50 at a time with Show more. Tablets and laptops keep the table. On phones, titled dashboard panels start folded to their title (`PanelBody`; tap to open, `openOnPhone` keeps one open) and metric cards drop their minimum height, so the key numbers come first. Dialogs and drawers require a title and use the standard content wrappers when the workflow is simple.

Pass an explicit `value` to every `NativeSelectOption`; the searchable wrapper
uses that prop to collect its selectable options.

Planner queue reviews keep current work running unless Stop running setup is
selected. Show Cancel stop only after a stop is selected. Use a labelled
queue-position selector and one compact `OperationalTable` per selected machine.
Show forecast dates after these decisions; keep sequential setup review.
Do not repeat drag handles, placement slots or generic step banners. Stop choices
are drafts until the planner action is saved; offer the normal session-close link
where required. Changing placement or a stop choice invalidates queue confirmation.

User-facing PDF actions open the authenticated in-app attachment viewer through
`AttachmentViewerLink`. PDF routes serve inline content for viewer previews and
attachment content only for the viewer's explicit **Download Original** action.
Exports such as CSV and Excel remain direct downloads.
PDF previews use the shared client-only `PdfPreview` renderer with page count,
Previous/Next controls and zoom. Do not embed PDFs in iframes: mobile browsers
may expose only the first page, and desktop settings can force a download.
Keep the PDF.js worker bundled locally and its version matched to React-PDF.

## Navigation shell

The shared sidebar uses a white surface with green foreground in light mode and
the existing dark surface in dark mode. Light green is reserved for hover and
expanded-navigation feedback; the current destination keeps a stronger brand
tint and green leading marker so hover never looks selected. Every submodule
uses its navigation icon rather than branch lines or bullet marks. Expand and
collapse motion uses only opacity and transform and honors reduced motion.
On phones and tablets, held upright or sideways, the sidebar is a slide-out
drawer; laptops and desktops keep the docked sidebar. Style the docked case with
the `docked:` variant (`globals.css`), which matches `useIsMobile`; `lg:` alone
also matches a tablet held sideways. On touch screens dialog and drawer footers,
and any long form's `data-slot="save-bar"` row, stay in view while scrolling, and
the on-screen keyboard shrinks the page instead of covering it.

## Approved exceptions

Low-level `Card` and native `table` are allowed only inside the canonical shared implementations. Complex multi-step workflow overlays may use the underlying dialog or sheet primitives when the standard wrapper cannot express their structure. Unique charts and operational visualizations may use bespoke layout, but their surrounding status, card, header, and state semantics remain canonical. Compact embedded identity bars are not page headers.

Record a new exception in this document before merging it. Prefer extending an existing primitive over adding an exception.

Access Administration uses the existing shell title for page identity. At the
user's request, omit its duplicate body banner. Its summary above the workspace
tabs follows the shared pinned, bounded card layout.

## Enforcement and extension

ESLint rejects feature imports/usages of raw `Table`, raw `Card`, native `table`, and `DashboardPageHeader`. `apps/web/lib/ui-conformity.test.ts` scans source and validates the living reference route.

When a primitive is insufficient:

1. Confirm the need is repeated or represents a distinct operational meaning.
2. Extend the narrowest existing primitive with typed props and semantic tokens.
3. Add a focused behavior or conformance test.
4. Demonstrate the state on `/ui-reference`.
5. Update this guide.

Before handoff, run `pnpm lint`, `pnpm typecheck`, `pnpm --filter web test`, and `pnpm build`; smoke-test `/ui-reference` with `pnpm dev:managed`.
