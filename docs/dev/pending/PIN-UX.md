# PIN-UX: field pinning that does not jump around

User complaint on v0.85.0: "pinning is really buggy: the 'pinned' mark shows under clickable buttons and rows jump around everywhere".

SQL impact: none (client-only). Shared contract: `SourceConfig.popularFields?: string[]` (written by the pin-config editor).

## Findings (v0.85.0)
- The pin mark was absolutely positioned and sat under the hover action buttons.
- On hover the name got `padding-right: 96px`, so the text shifted/re-ellipsised.
- A pinned row left Available instantly, under the cursor.
- Fields auto-promoted to Popular by usage re-entered Popular right after an unpin, so unpin looked like a no-op.
- Test-harness gotcha: the field list re-renders while it loads; a pointer on a row during that is a real mouse-leave. Specs wait for "Loading..." to clear plus 1s.

## Design
- Fixed 22px pin slot at the row's right edge (always reserved). Pinned: mark. Hover/focus: the toggle in the same place. Hover actions sit left of the slot.
- No width change on hover: the name tail fades with a CSS mask under the actions.
- Mouse pin/unpin: the mark flips at once, the row stays in its old group until the pointer leaves the row (or the sidebar / the popover closes). `hold {id, prevPins}` in FieldSidebar.
- Keyboard pin/unpin (Enter/Space, `detail === 0`): the row moves at once and focus follows it to its pin button (`data-pin-for`).
- Order: admin pins first, then personal pins in pin order, then usage-ranked auto fields (`mergePins`, `popularWithPins`).
- Admin pins (`config.popularFields`): shown with a lock, "X is pinned by admin", no toggle; popover button disabled.
- Popover: Pin / Unpin button.
- Auto-promoted fields: an explicit unpin dismisses the field from usage-based Popular for the rest of the session (in-memory, per sidebar); pinning it again clears the dismissal. Predictable: unpin always removes the row from Popular. After a reload usage ranking applies again. `popularWithPins(..., dismissed)`.

## Accessible names
- Row toggle: `Add <name> to popular fields` / `Remove <name> from popular fields` (aria-pressed).
- Admin: img `<name> is pinned by admin` (no button).
- Popover: `Pin <name> to popular fields` / `Unpin <name> from popular fields` / `<name> is pinned by admin` (disabled).
- Removed: img `Pinned to popular fields`.

## CHANGELOG
- Pinning a field no longer overlaps the hover buttons or shifts the row: the pin has its own fixed slot at the row's right edge.
- Pinning or unpinning with the mouse keeps the row in place until the pointer leaves it; keyboard pinning moves the row and keeps focus on it.
- Pinned fields are listed in the order they were pinned; Pin / Unpin is also in the field popover.
- Fields pinned by an admin (data view `popularFields`) are listed first and locked.
- Unpinning a field that was also auto-promoted by usage now removes it from Popular for the session.

## TESTING
- jest: `fieldUsage` (mergePins, pin order, dismissed). e2e `tests/features/pin-ux.spec.ts`, `r12-pin.spec.ts` pass on a private Grafana; `parity-grid.spec.ts` passes (the "surrounding documents" test is load-flaky: failed once, passed on rerun).
- Screenshots: `C:\Users\Ariel\co-wt\pin-ux-shots\after-*.png`.

## Deferred
- Dismissal is session-only; not persisted.
- Narrow-sidebar screenshot only partially shows the pin slot (crop); layout verified by bounding-box assertions.
- Likely merge conflicts: FieldSidebar.tsx / FieldItem.tsx with doc-default (the "Document" row).
