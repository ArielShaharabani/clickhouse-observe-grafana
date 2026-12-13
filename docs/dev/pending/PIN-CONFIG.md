# PIN-CONFIG: admin-defined Popular fields per data view

SQL impact: none (config only).

## CHANGELOG
- Data view editor (Advanced > "Popular fields"): admins pick a fixed, ordered list of fields that Discover always lists first in "Popular fields" for everyone using the view. Saved as `popularFields` in the data view (personal and shared/provisioned).

## Decision
- `SourceConfig.popularFields?: string[]` holds field ids in the SAME format as the per-browser pins (`FieldModel.id`, what FieldSidebar passes to `toggleFieldPin`/`popularWithPins`; e.g. `ServiceName`, `LogAttributes.http.method`, JSON paths, map keys as discovery names them). Order = display order.
- Sanitized in `normalizeView` (src/data/dataViews.ts) with `cleanPins` from state/fieldUsage.ts: strings only, non-empty, <=300 chars, deduped, max 50; empty list removes the key. Applies to shared, provisioned, legacy and personal views.
- Editor: MultiSelect with `allowCustomValue` (so map keys not discovered up front can be typed); saved ids discovery does not find stay listed. Selection order is the saved order.
- Not in the display logic: pin-ux must merge `popularFields` ahead of user pins/usage and make them non-unpinnable.

## TESTING
- jest: src/data/__tests__/dataViewsNormalize.test.ts (sanitize, round trip).
- e2e tests/features/pin-config.spec.ts: passes on :3073 (round trip save + reopen).

## Deferred
- Sidebar rendering and unpin protection (pin-ux).
- Reordering by drag; order follows selection order.
