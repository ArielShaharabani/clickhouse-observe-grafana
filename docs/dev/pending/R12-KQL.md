# R12-KQL: KQL bar mapped against real Kibana 9.5.6

SQL impact: none (suggestion UI only). Full table: `docs/spec/kql-interactions.md`; scripts in
`C:\Users\Ariel\co-wt\r12-kql-scripts\`, screenshots in `C:\Users\Ariel\kibana-compare\round12-kql\`.

## CHANGELOG
- KQL bar: recent searches are listed after the suggestions (newest first, substring match, accept fills the bar without running).
- KQL bar: ArrowDown/ArrowUp wrap; ArrowUp with nothing highlighted moves the caret; ArrowDown on a closed list no longer reopens it; Tab no longer accepts (closes the list, focus moves on) as in Kibana.
- KQL bar: field lists are no longer cut at 12 rows (scrolls); the `not` row is gone (Kibana never offers it).
- KQL bar: after `field ` the list is operators (Kibana order `: <= >= < > :*`) then and/or; a stray word after a value suggests nothing.
- KQL bar: `{` pairs like `( [ "`; brackets pair even right before a word.

## Decision
- Kibana 9.5.6 DOES auto-pair `( [ { "`; the earlier assumption was wrong, our pairing now matches it.
- Kept as supersets: numeric/date value suggestions, case-insensitive substring value match, suggestions with the caret mid-word, Map keys as a drilldown.
- Kibana quirks not copied: doubled space after a mid-value accept; the field repeated at the top of the `field ` list.
- Test (a): the e2e now waits for the `"auth"` row before ArrowDown (Kibana also accepts whatever row is shown, it never waits). Test (b): cap removed.

## TESTING
- jest: kql + SearchBar 255 pass. typecheck/build green; lint 0 new errors (the LogsExplorer.tsx:700 error is base, fixed on batch-18).
- e2e `tests/features/r12-kql-brackets.spec.ts` (4 tests): not run (coordinator).

## Deferred
- Recent-search count shown (10) and stored (50) are guesses (Kibana showed all 10 distinct entries).
- Kibana shows no list for a caret mid-field-name before `:`; ours does (kept).
