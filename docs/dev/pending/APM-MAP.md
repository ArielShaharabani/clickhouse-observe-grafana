# APM-MAP: service map (feature 10)

SQL impact: new read-only queries on `otel_metrics_sum` / `otel_metrics_histogram` (service graph series) and, when a search or
environment is active, on `otel_traces` (client spans self-joined with their child server spans). No schema change.

## CHANGELOG
- APM service map (`apm/service-map`): Grafana's Node graph (PanelRenderer `nodeGraph`) on the collector's service graph edges.
- Nodes: services and dependencies (database, messaging, external) with average latency, throughput, a failed/ok arc and an icon; edges show throughput and latency, red when 10 % or more fail.
- Click a node: Grafana's context menu offers Details (service overview, or `apm/dependencies/overview?dep=`), Explore spans in Discover (context kept), Focus map on this node.
- Service-scoped map: `focus` + `hops` URL keys, a "Focus on" select and a Hops input; `ServiceMapGraph` is exported so a service tab can embed it.
- Search, filters and environment switch the source to raw spans automatically; the info icon says which source drew the map.

## Decision
- Vanilla Grafana first: the built-in Node graph does layout, zoom, pan, grid, node/edge hover and the context menu with data links. Custom code is only the data frames and the URLs. Kibana's minimap, find box, legend, fullscreen and copy-to-dashboard are not built (Node graph has zoom controls and a legend-less palette); they are deferred, not custom-drawn.
- Source: `sg` (service graph connector) without conditions, `raw` with any (rebase DC-MAP-01). Counter growth over the range = last value in range minus last value before it per series (series = Attributes + StartTimeUnix), latency from the `_client` histogram Sum/Count.
- Callers that no instrumented service made (`client = user`, `virtual_node = client`) are dropped, as are browser (`webjs`) exit spans in raw mode. A virtual server row for a client that also has a paired row to the same server is folded into the real edge.
- Node stats are "calls received": entry points nobody instrumented calls show no latency (the service overview has their numbers).
- Node popover with stats is replaced by the Node graph's own tooltip/menu (`detail__*` fields).

## Data source per panel
- Map edges: sg (no conditions) or raw. Measured on the lab (15 min): sg 0.37 s wall including docker exec; raw filtered by `ServiceName` 0.7 s.

## TESTING
| Case | Where | Status |
| --- | --- | --- |
| Source choice, sg/raw row mapping, graph building, focus, frames | `src/apm/__tests__/serviceMap.test.ts` | jest |
| Whole map, focus + hops, unknown focus | `tests/features/apm-map.spec.ts` | not run (coordinator) |

## Notes from the browser check
- Screenshots: `C:/Users/Ariel/co-wt/apm-map-shots/{map,focus,menu,raw,after-details}.png`. The node context menu shows Details / Explore spans in Discover / Focus map on this node; Details lands on the service overview keeping range and search.
- Raw mode is not exact for uninstrumented hops: an exit span whose child span is missing shows a dependency node (e.g. `email:6060` next to `email`).
- Entry points with no incoming edge show "- / 0 tpm" in the node.

## Deferred
- Kafka producer -> consumer edges (consumers carry span links, not parents; rebase DC-MAP-01 join on `Links`).
- Grouping of 4+ same-type dependency targets (DC-MAP-02); URL-named load-generator nodes stay separate on sg.
- Isolated services (no connections) from spanmetrics; badges (alerts/SLOs, DC-MAP-05, unavailable); anomaly colours (no ML).
- Minimap, find-in-map, legend, fullscreen, copy to dashboard, `Show in service map` from a trace.
- Service node popover with service-overview stats (DC-MAP-04); dependency popover stats (DC-MAP-03).
- Embedding the focused map in the service overview card (component is ready, ServiceOverview is another agent's file).

## Fix round (manual QA, 2026-12-16)
- Initial fit: Grafana's Node graph keeps scale 1 and does not fit itself to its panel (the old fixed 640 px panel cropped a 940 x 1564 drawing). `ServiceMapGraph` measures the drawing (`getBBox` of the graph group once the async layout settles) and sizes the panel to it (+96 px, 640..2400), so nothing is cropped and the legend clears the nodes. Whole map and focus map checked.
- Popover: `title` / `subTitle` fields get display names (Name / Type); counts are text fields (a number field shows two decimals and a "short" unit). The "Open in Explore" group heading above the links is Grafana's own and cannot be removed from the data frame (deferred, cosmetic).
- Details of a backend node now lands on a dependency page with data (see APM-DEPS.md).

## v2 map-data
Built (pure functions, jest in `__tests__/serviceMap.test.ts`):
- `EdgeStat.subtype` (raw: `DESTINATION_SUBTYPE` incl. grpc/http; sg: `client_db.system.name` / `client_messaging.system`, else name hints such as redis/valkey/postgres/kafka, else `http`). Node gets `subtype`. `valkey-cart` is now `db`/`valkey` (not external). sg targets that are URLs (`http://host:8080/path`) become the host. A target the service graph calls `unknown` stays a node named `unknown` (the data does name it so).
- `serviceLanguagesQuery` (DC-MAP-03) -> `Record<service, language>`, probe of first/last 5 min of the range. Lab: ~0.1-0.9 s incl. docker exec at 1 h and 24 h. Passed as `buildServiceGraph(stats, { languages })`.
- `messagingConsumersQuery` (DC-MAP-04): Consumer spans per service/system/topic. Lab: 0.5 s 1 h, 1.5 s 24 h. `buildServiceGraph(stats, { consumers })` adds topic -> consumer edges (sg node `kafka` matches by system, raw `kafka/orders` by system/topic) and counts them as calls received by the consumer.
- Two-way edges (`serviceMap/group.ts mergeBidirectional`): A->B + B->A = one edge with `bidirectional`, `forward`, `reverse` (`EdgeDirection`), totals summed.
- Kibana grouping (`groupExternals`): >= 4 `external` dependencies with the identical caller set -> `group` node `N resources` (`members`, id `>group:<callers>`); edges per caller rewritten. Applied after focus; `{ group: false }` turns it off.
- Raw edges query cost is unchanged apart from one extra `any(subtype)` column (lab 1 h ~5 s, 24 h ~37 s: the existing join, not new).
Deferred: grpc subtype on the sg path (the connector has no rpc attribute); consumers do not yet split per topic on the sg path.
## v2 map-visuals
Built: `flow/style.ts` (healthOf thresholds >0 / >=1% / >=5%, HEALTH_COLORS token paths + healthColor(theme, level), HEALTH_LABELS/LEVELS for the legend, nodeSize 32-60 by sqrt, edgeWidth 1-6, edgeColor, serviceBadge, dependencyIcon, handleSides, edgeLabelText), `nodes/{ServiceNode,DependencyNode,GroupNode,nodeStyles}`, `edges/MapEdge` (own per-edge arrow marker, both ends when bidirectional, optional label). Jest for the pure helpers.
Decisions: language shown as a 2-letter badge (no icon assets, air-gapped); db/messaging = diamond, external = rounded square, cache = bolt icon; node health ring on dependencies too.
Deferred: browser check (canvas not merged at time of build), real language logos.
## v2 map-popover

Built: `flow/popover/{NodePopover,EdgePopover,stats,Popover.styles}`: title + kind/subtype/language, Latency / Throughput / Failed rate (avg.), group member list ("External resources"), buttons Service details / Dependency details, Focus map, Open in Discover; Esc and close button; dialog aria-labels from the Kibana spec ("Details for X. Press Escape to close."); dependency note (stats = calls received). `urls.ts`: `nodeUrls` now returns `MapLinks` (no more `frames.ts` import), `edgeDiscoverUrl` (caller client spans), group nodes get an empty details link (popover hides Details/Focus).
Deferred: positioning/anchoring (canvas owns it); per-direction stats for two-way edges (needs map-data fields; popover shows combined with a note); browser check not run (canvas not merged yet).
## v2 map-canvas

Built: `components/ServiceMapGraph.tsx` rewritten on React Flow (PanelRenderer / Node graph removed); `serviceMap/flow/layout.ts` (dagre, LR/TB, nodesep 80, ranksep 120, boxes from 32-60 px sqrt sizes + label room), `flow/build.ts` (graph -> nodes/edges, find helpers), `flow/links.ts` (edge Discover url), `flow/controls/{Legend,FindBox,LayoutToggle,SizeGate}.tsx`. Canvas: Controls (zoom, fit, fullscreen), MiniMap, Background, fit on data/focus/layout change, full-height container (`max(480px, 100vh - 300px)`), size gate above 100 nodes ("Show anyway", reset per focus), find box (Ctrl/Cmd+K, Enter/arrows, `matched` flag, recentres on the active match), click node/edge -> NodePopover/EdgePopover near the click (Esc / pane click closes), Tab to a node + Enter opens its popover, region aria-label. Layout toggle in the page (URL key `layout=vertical`, new `APM_URL.mapLayout`). Spec: `tests/features/apm-map.spec.ts` (new: canvas, legend, layout, find, popover tests; not run). Jest: `__tests__/serviceMapFlow.test.ts`.

Decisions: popover is positioned by the canvas (absolute in the canvas box, clamped), content is the popover owner's. Node sizes for layout are computed in layout.ts (`nodeSize`); switch to visuals' `style.ts` sizes when it lands. Legend health colours are literals mirroring the thresholds; swap to `HEALTH_COLORS` from style.ts.

Deferred: `serviceMap/frames.ts` not deleted (urls.ts imports `NodeUrls`, `__tests__/serviceMap.test.ts` imports `toNodeGraphFrames`: owners popover / data must drop those first); edge Discover url does not filter by target; no arrow-key adjacent-node navigation (Tab + Enter only); focus-pop does not announce "Focused on".
