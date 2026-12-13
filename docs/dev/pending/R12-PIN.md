# R12-PIN: pin fields into Popular fields by hand

SQL impact: none (client-side only; no query changes).

## CHANGELOG
- Discover field list: every field row has an "Add to popular fields" / "Remove from popular fields" action (pin icon, shown on hover/focus). Pinned fields are listed first under Popular fields with a pin mark, are remembered per browser and table, and do not count against the automatic top-5 cap.

## Decision
- Popularity lives in `localStorage` (`clickhouse-observe.fieldUsage`, per viewer and `database.table`), not in the data view, so pins use the same scope: new key `clickhouse-observe.fieldPins`, `{ "<db.table>": [fieldId, ...] }`. Shared data views are not affected (popularity was never shared).
- Sanitized on load by `cleanPins`: array of non-empty strings up to 300 chars, de-duplicated, max 50; own-property lookup of the table key; corrupt or blocked storage degrades to no pins (in-memory pins still work for the page view).
- Eligibility is the same as for automatic popular fields (`popularWithPins`): a pinned id that is not a listed field of the current data view (gone, or hidden by the name/type filter) is skipped but kept in storage; pinned fields that are selected columns show under Selected and can still be unpinned there.
- Pin action is a row action next to the filter/add-column buttons (not in the stats popover) so it works for every row type incl. Map keys/JSON paths that appear as rows.

## TESTING
| Check | Result |
| --- | --- |
| jest `src/state/__tests__/fieldUsage.test.ts` (pin toggle, sanitize, blocked storage, cap/ordering) | pass (104 tests across state + FieldSidebar + parityGrid suites) |
| e2e `tests/features/r12-pin.spec.ts` | not run (coordinator) |

## Deferred
- Pins are per browser; syncing them via the data view settings would need a plugin settings schema change.
- Reordering pins by drag.
