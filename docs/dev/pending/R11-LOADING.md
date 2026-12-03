# R11-LOADING

No SQL change.

## CHANGELOG
- Discover: after switching data view, the Fields sidebar shows "Loading fields…" instead of the previous view's fields, and the table shows its loading state instead of the previous view's rows.
- Discover: the Documents / Field statistics view is remembered per session tab (URL param `rt=stats`, kept in the stored tab) and restored on tab switch and reload.

## Decision
- Rows are tagged with the data view they were read for (`viewDataKey` = table + column mapping); a mismatch hides them (`rowsAreStale`). Fields are hidden while `fieldsFor` differs from the active table. A same-view refresh keeps its rows and overlay as before.
- `rt` is in the tab state (`STATE_PARAMS`) but not in `SHAREABLE_PARAMS`: shared links open on Documents.

## TESTING
- `tests/features/r11-loading.spec.ts`: passed on co-r11-loading (3042), with disc-fieldstats-01 and disc-nav-01.

## Deferred
- Patterns tab does not exist; nothing to remember.
