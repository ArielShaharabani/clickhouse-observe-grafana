import { dateTime } from '@grafana/data';
import { infraInstancesQuery, rollup, InfraInstance } from '../contracts/infra';
import {
  CatalogEntry,
  catalogQuery,
  groupSeries,
  instanceTableQuery,
  instancesQuery,
  metricConditions,
  operationsQuery,
  panelQuery,
  splitInstances,
} from '../contracts/metrics';
import { autoPanel, autoPanels, chosenRuntime, dispatch } from '../metrics/dispatch';
import { discoverMetricUrl, metricKql, visualizeMetricUrl } from '../metrics/handoff';
import { INSTANCE_COLUMNS } from '../metrics/instanceColumns';
import { JAVA_PANELS, PYTHON_PANELS, resolvePanels, RUNTIME_PANELS, RUNTIMES } from '../metrics/panels';
import { parseInstances } from '../metrics/useMetricsScope';
import { requestPanels } from '../components/RequestsSection';
import { toApmSeries } from '../components/MetricPanel';
import { PROTOCOLS } from '../metrics/dispatch';
import { MetricsScope, scopeConditions, seriesSql } from '../sql/metrics';
import { DataView } from '../../types';

const scope: MetricsScope = { database: 'otel', service: 'kafka', conditions: [], instances: [], bucketSeconds: 60, split: false };

function entry(name: string, kind: CatalogEntry['kind'] = 'up-down', extra: Partial<CatalogEntry> = {}): CatalogEntry {
  const table = kind === 'gauge' ? 'gauge' : kind === 'histogram' ? 'histogram' : 'sum';
  return { name, kind, table, unit: '', description: '', points: 10, series: 1, lastSeen: 0, attributes: [], sdkLanguage: '', runtimeName: '', ...extra };
}

describe('series SQL', () => {
  it('scopes to the service, skips derived rows and filters instances', () => {
    const c = scopeConditions({ ...scope, instances: ["a'b"], conditions: ["ResourceAttributes['x'] = 'y'"] });
    expect(c[0]).toBe("ServiceName = 'kafka'");
    expect(c[1]).toContain("ScopeName != 'spanmetricsconnector'");
    expect(c.join(' ')).toContain("IN ('a\\'b')");
    expect(c[c.length - 1]).toBe("ResourceAttributes['x'] = 'y'");
  });

  it('level: three aggregation levels over the right table', () => {
    const sql = seriesSql(scope, JAVA_PANELS[2].series[0]);
    expect(sql).toContain('otel_metrics_sum');
    expect(sql).toContain("MetricName = 'jvm.memory.used'");
    expect(sql).toContain("Attributes['jvm.memory.type'] = 'heap'");
    expect(sql).toMatch(/avg\(v2\)/);
    expect(sql).toMatch(/sum\(v\) AS v2/);
  });

  it('rate: window deltas, restart and baseline handling, per-minute scale', () => {
    const sql = seriesSql(scope, { kind: 'rate', table: 'sum', metrics: ['x'], label: 'x', scale: 60 });
    expect(sql).toContain('lagInFrame');
    expect(sql).toContain('NOT reset');
    expect(sql).toContain('NOT no_baseline');
    expect(sql).toContain('per_s * 60');
  });

  it('histogram: delta buckets and interpolated percentiles', () => {
    const sql = seriesSql(scope, { kind: 'hist', table: 'histogram', metrics: ['h'], label: 'p95', stat: 'p95' });
    expect(sql).toContain('otel_metrics_histogram');
    expect(sql).toContain('arrayCumSum');
    expect(sql).toContain('toFloat64(p95)');
  });

  it('split mode keys each series by instance', () => {
    const sql = seriesSql({ ...scope, split: true }, JAVA_PANELS[0].series[0]);
    expect(sql).toContain("' / '");
    expect(sql).toContain("service.instance.id");
  });

  it('a panel with several series unions them', () => {
    expect(panelQuery(scope, JAVA_PANELS[2]).sql.match(/UNION ALL/g)).toHaveLength(2);
  });

  it('quotes metric names', () => {
    const sql = seriesSql(scope, { kind: 'level', table: 'gauge', metrics: ["a'b"], label: 'x' });
    expect(sql).toContain("MetricName = 'a\\'b'");
  });
});

describe('contracts', () => {
  it('catalog reads the three tables and groups by metric', () => {
    const q = catalogQuery(scope);
    expect(q.sql.match(/UNION ALL/g)).toHaveLength(2);
    expect(q.sql).toContain('GROUP BY MetricName');
    const [e] = q.map([{ name: 'm', kind: 'counter', unit: 's', description: 'd', points: '4', series: '2', last_seen: 1000, attributes: ['k'], lang: 'java', runtime_name: 'JDK' }]);
    expect(e).toMatchObject({ name: 'm', kind: 'counter', table: 'sum', points: 4, series: 2, attributes: ['k'], sdkLanguage: 'java', runtimeName: 'JDK' });
  });

  it('instances ignore the instance filter', () => {
    expect(instancesQuery({ ...scope, instances: ['x'] }).sql).not.toContain("IN ('x')");
  });

  it('groupSeries builds one series per key with null gaps', () => {
    const s = groupSeries([
      { t: 1000, k: 'a', value: 1 },
      { t: 2000, k: 'a', value: null },
      { t: 1000, k: 'b', value: 'x' },
    ]);
    expect(s).toHaveLength(2);
    expect(s[0].points).toEqual([
      { time: 1000, value: 1 },
      { time: 2000, value: null },
    ]);
    expect(s[1].points[0].value).toBeNull();
  });

  it('instance table: NULL when the metric is absent', () => {
    const q = instanceTableQuery(scope, INSTANCE_COLUMNS.java);
    expect(q.sql).toContain('countIf(');
    const map = q.map([{ inst: 'i1', c0: 0.1, c1: null, c2: 5, c3: undefined }]);
    expect(map.get('i1')).toEqual({ cpu: 0.1, heap: null, nonheap: 5, threads: null });
  });

  it('operations table carries the error expression', () => {
    const p = PROTOCOLS[0];
    const { base } = requestPanels({ ...p, metric: p.metrics[0], toSeconds: 1 });
    const q = operationsQuery(scope, base, p.operation, p.error, 900);
    expect(q.sql).toContain('error_ratio');
    expect(q.sql).toContain('http.route');
    expect(q.map([{ k: 'GET /', requests: 4, per_s: 1, error_ratio: null, avg_v: 0.1, p50: 0.1, p95: 0.2, p99: 0.3 }])[0].errorRatio).toBeNull();
  });

  it('keeps only the search conditions the metric tables can answer', () => {
    expect(metricConditions(["ResourceAttributes['a'] = 'b'", "SpanName = 'x'"])).toEqual(["ResourceAttributes['a'] = 'b'"]);
  });

  it('splitInstances: selection wins, else the ten busiest', () => {
    const opts = Array.from({ length: 12 }, (_, i) => ({ value: `i${i}`, sourceKey: '', points: 12 - i, lastSeen: 0, host: '' }));
    expect(splitInstances(['z'], opts)).toEqual(['z']);
    expect(splitInstances([], opts)).toHaveLength(10);
  });

  it('parseInstances validates the URL value', () => {
    expect(parseInstances(undefined)).toEqual([]);
    expect(parseInstances('a, b,,')).toEqual(['a', 'b']);
    expect(parseInstances(`${'x'.repeat(201)},ok`)).toEqual(['ok']);
    expect(parseInstances(Array.from({ length: 30 }, (_, i) => `i${i}`).join(','))).toHaveLength(20);
  });
});

describe('dispatch', () => {
  it('detects runtimes from metric names, not the SDK label', () => {
    const d = dispatch([entry('jvm.thread.count'), entry('jvm.class.count'), entry('cpython.gc.collections', 'counter')]);
    expect(d.runtimes).toEqual(['java', 'python']);
    expect(chosenRuntime(d, undefined)).toBe('java');
    expect(chosenRuntime(d, 'python')).toBe('python');
    expect(chosenRuntime(d, 'bogus')).toBe('java');
    expect(chosenRuntime(d, 'generic')).toBe('generic');
  });

  it('go needs the goroutine sentinel', () => {
    expect(dispatch([entry('go.config.gogc')]).runtimes).toEqual([]);
    expect(dispatch([entry('go.goroutine.count')]).runtimes).toEqual(['go']);
  });

  it('no evidence = generic; label falls back to the SDK language', () => {
    const d = dispatch([entry('http.server.request.duration', 'histogram', { sdkLanguage: 'rust' })]);
    expect(chosenRuntime(d, undefined)).toBe('generic');
    expect(d.runtimeLabel).toBe('rust');
    expect(d.protocols).toHaveLength(1);
  });

  it('prefers the current semantic-convention name and scales legacy ms to seconds', () => {
    expect(dispatch([entry('rpc.server.duration', 'histogram')]).protocols[0].toSeconds).toBe(0.001);
    expect(dispatch([entry('rpc.server.call.duration', 'histogram'), entry('rpc.server.duration', 'histogram')]).protocols[0].metric).toBe('rpc.server.call.duration');
  });

  it('auto panels skip claimed prefixes; counters become rates', () => {
    const cat = [entry('quotes', 'counter'), entry('jvm.thread.count'), entry('process.cpu.time', 'counter'), entry('demo.x', 'gauge')];
    expect(autoPanels(cat, true).map((p) => p.id)).toEqual(['auto:quotes', 'auto:demo.x']);
    expect(autoPanels(cat, false).map((p) => p.id)).toContain('auto:process.cpu.time');
    expect(autoPanel(entry('quotes', 'counter')).series[0].kind).toBe('rate');
  });
});

describe('panels', () => {
  it('drops series whose metric is absent and lists the missing names', () => {
    const { drawn, missing } = resolvePanels(JAVA_PANELS, new Set(['jvm.memory.used', 'jvm.memory.committed']));
    expect(drawn.map((p) => p.id)).toEqual(['J03', 'J04']);
    expect(drawn[0].series).toHaveLength(2);
    expect(missing).toContain('jvm.memory.limit');
    expect(missing).toContain('jvm.cpu.time');
  });

  it('never draws a legacy series next to its current-name sibling', () => {
    const both = resolvePanels(PYTHON_PANELS, new Set(['process.memory.usage', 'process.runtime.cpython.memory']));
    expect(both.drawn[0].series.map((s) => s.label)).toEqual(['RSS']);
    const legacy = resolvePanels(PYTHON_PANELS, new Set(['process.runtime.cpython.memory']));
    expect(legacy.drawn[0].series.map((s) => s.label)).toEqual(['RSS (legacy)']);
  });

  it('every runtime has panels and instance columns with unique ids', () => {
    for (const r of RUNTIMES) {
      const ids = RUNTIME_PANELS[r].map((p) => p.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(INSTANCE_COLUMNS[r].length).toBeGreaterThan(0);
    }
  });

  it('chart series: largest first, capped at ten', () => {
    const data = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, points: [{ time: 1, value: i }] }));
    const out = toApmSeries(data, () => 'red');
    expect(out).toHaveLength(10);
    expect(out[0].name).toBe('k11');
  });

  it('request panels re-bind to the chosen metric', () => {
    const p = { ...PROTOCOLS[1], metric: 'rpc.server.duration', toSeconds: 0.001 };
    const { charts } = requestPanels(p);
    expect(charts.map((c) => c.id)).toEqual(['R01', 'R02', 'R03']);
    expect(charts[2].series).toHaveLength(4);
    expect(charts[2].series[0].scale).toBe(0.001);
    expect(charts[0].series[0].metrics).toEqual(['rpc.server.duration']);
  });
});

describe('hand-off', () => {
  const view = (table: string): DataView =>
    ({ id: `v-${table}`, name: table, origin: 'shared', logsTable: table, columns: { timestamp: 'TimeUnix' }, createdAt: '' }) as unknown as DataView;
  const range = { from: dateTime(0), to: dateTime(60000), raw: { from: dateTime(0), to: dateTime(60000) } };
  const handoff = (views: DataView[]) => ({ views, service: 'kafka', search: '', filters: [], timeRange: range });

  it('needs a data view on the metric table', () => {
    expect(visualizeMetricUrl(handoff([]), JAVA_PANELS[0].series)).toBeUndefined();
    expect(discoverMetricUrl(handoff([view('otel_metrics_sum')]), JAVA_PANELS[0].series)).toBeUndefined();
  });

  it('builds a Visualize link on the right view', () => {
    const r = visualizeMetricUrl(handoff([view('otel_metrics_gauge')]), JAVA_PANELS[0].series);
    expect(r?.url).toContain('visualize');
    expect(r?.fidelity).toBe('exact');
    expect(discoverMetricUrl(handoff([view('otel_metrics_gauge')]), JAVA_PANELS[0].series)).toContain('v-otel_metrics_gauge');
  });

  it('histogram panels are partial, attribute conditions are approximate', () => {
    const h = visualizeMetricUrl(handoff([view('otel_metrics_histogram')]), JAVA_PANELS.find((p) => p.id === 'J09')!.series);
    expect(h?.fidelity).toBe('partial');
    const a = visualizeMetricUrl(handoff([view('otel_metrics_sum')]), JAVA_PANELS[2].series);
    expect(a?.fidelity).toBe('approximate');
  });

  it('KQL carries metric names and attribute values', () => {
    expect(metricKql(JAVA_PANELS[2].series)).toBe(
      'MetricName:("jvm.memory.used" or "jvm.memory.committed" or "jvm.memory.limit") and Attributes.jvm.memory.type:"heap"'
    );
  });
});

describe('infrastructure', () => {
  const inst = (o: Partial<InfraInstance>): InfraInstance => ({
    instance: 'i', host: '', container: '', pod: '', namespace: '', node: '', os: '', language: '', cpuCores: null, cpuSource: '', memoryBytes: null, memorySource: '', lastSeen: 100, ...o,
  });

  it('rolls instances up by container, summing what is reported and keeping NULL otherwise', () => {
    const groups = rollup(
      [inst({ instance: 'a', container: 'c1', memoryBytes: 5, memorySource: 'v8js.memory.heap.used' }), inst({ instance: 'b', container: 'c1', memoryBytes: 7, lastSeen: 10 }), inst({ instance: 'c', host: 'h' })],
      'container',
      50
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ key: 'c1', memoryBytes: 12, cpuCores: null, live: 1, memorySource: 'v8js.memory.heap.used' });
    expect(rollup([inst({ host: 'h' })], 'pod', 0)).toEqual([]);
  });

  it('instance probe reads CPU and memory by source rank and skips derived rows', () => {
    const q = infraInstancesQuery(scope);
    expect(q.sql).toContain("ScopeName != 'spanmetricsconnector'");
    expect(q.sql).toContain("'jvm.cpu.time'");
    expect(q.sql).toContain('LEFT JOIN');
    const [row] = q.map([{ inst: 'i', host: 'h', container: 'c', cpu_cores: null, memory_bytes: 3, mem_src: 'jvm.memory.used', last_seen: 1000 }]);
    expect(row).toMatchObject({ cpuCores: null, memoryBytes: 3, container: 'c' });
  });
});
