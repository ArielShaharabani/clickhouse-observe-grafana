import { of } from 'rxjs';
import { burnRateParams, findBurnRateRule } from '../slo/alertRule';
import { sloBurnRateSql } from '../slo/burnSql';
import {
  budgetRemainingPercent,
  burnRate,
  isPartialWindow,
  readSlos,
  Slo,
  sliPercent,
  sloError,
  sloState,
  sloStatus,
  slosOfService,
  worstStatus,
} from '../slo/model';
import { toSloCounts } from '../slo/queries';
import { sloSparkSql, sloSummarySql } from '../slo/sql';
import { buildRule } from '../alerts/ruleModel';
import { saveApmSettings } from '../settingsStore';

const fetch = jest.fn();
jest.mock('@grafana/runtime', () => ({
  config: { bootData: { user: {} } },
  getBackendSrv: () => ({ fetch }),
}));

const SLO: Slo = {
  id: 'slo_1',
  name: 'Checkout availability',
  service: 'checkout',
  transactionType: '',
  transactionName: '',
  sli: 'availability',
  target: 99.5,
  windowHours: 168,
};
const LATENCY: Slo = {
  ...SLO,
  id: 'slo_2',
  sli: 'latency',
  thresholdMs: 500,
  transactionType: 'request',
  transactionName: "GET /it's",
};

describe('SLI, budget and burn rate', () => {
  it('computes the SLI', () => {
    expect(sliPercent({ good: 995, total: 1000 })).toBeCloseTo(99.5);
    expect(sliPercent({ good: 0, total: 0 })).toBeNull();
  });

  it('burns 1x at the target, 0 with no bad transactions', () => {
    expect(burnRate({ good: 995, total: 1000 }, 99.5)).toBeCloseTo(1);
    expect(burnRate({ good: 1000, total: 1000 }, 99.5)).toBe(0);
    expect(burnRate({ good: 90, total: 100 }, 99)).toBeCloseTo(10);
    expect(burnRate({ good: 0, total: 0 }, 99)).toBeNull();
    expect(burnRate({ good: 1, total: 1 }, 100)).toBeNull();
  });

  it('leaves 100% of the budget with no failures, 0 at the target, negative beyond', () => {
    expect(budgetRemainingPercent({ good: 1000, total: 1000 }, 99.5)).toBe(100);
    expect(budgetRemainingPercent({ good: 995, total: 1000 }, 99.5)).toBeCloseTo(0);
    expect(budgetRemainingPercent({ good: 990, total: 1000 }, 99.5)).toBeCloseTo(-100);
    expect(budgetRemainingPercent({ good: 997, total: 1000 }, 99.5)).toBeCloseTo(40);
  });

  it('classifies the status', () => {
    expect(sloStatus(null, null)).toBe('noData');
    expect(sloStatus(0, 0)).toBe('breaching');
    expect(sloStatus(-5, 0)).toBe('breaching');
    expect(sloStatus(10, 0.2)).toBe('atRisk');
    expect(sloStatus(80, 1.5)).toBe('atRisk');
    expect(sloStatus(80, 0.5)).toBe('healthy');
    expect(worstStatus(['healthy', 'atRisk', 'noData'])).toBe('atRisk');
    expect(worstStatus(['noData'])).toBe('noData');
  });

  it('builds the state and flags a window the data does not cover', () => {
    const now = Date.parse('2026-12-18T12:00:00Z');
    const counts = toSloCounts({
      good_w: 996,
      total_w: 1000,
      good_1h: 90,
      total_1h: 100,
      good_6h: 500,
      total_6h: 500,
      good_5m: 5,
      total_5m: 5,
      first_ms: now - 72 * 3_600_000,
    });
    const s = sloState(SLO, counts, now);
    expect(s.sli).toBeCloseTo(99.6);
    expect(s.budgetRemaining).toBeCloseTo(20);
    expect(s.burn1h).toBeCloseTo(20);
    expect(s.burn6h).toBe(0);
    expect(s.coveredHours).toBeCloseTo(72);
    expect(isPartialWindow(SLO, s)).toBe(true);
    const day = { ...SLO, windowHours: 24 };
    expect(isPartialWindow(day, sloState(day, counts, now))).toBe(false);
  });

  it('reads empty results as no data', () => {
    const c = toSloCounts(undefined);
    expect(c.window.total).toBe(0);
    expect(c.firstSeen).toBeNull();
    expect(sloState(SLO, c).status).toBe('noData');
  });

  it('validates a definition', () => {
    expect(sloError(SLO)).toBeNull();
    expect(sloError({ ...SLO, name: ' ' })).toMatch(/name/);
    expect(sloError({ ...SLO, service: '' })).toMatch(/service/i);
    expect(sloError({ ...SLO, target: 100 })).toMatch(/Target/);
    expect(sloError({ ...SLO, sli: 'latency' })).toMatch(/threshold/);
    expect(sloError({ ...SLO, windowHours: 5 })).toMatch(/window/i);
  });
});

describe('SLO SQL', () => {
  it('scopes the spanmetrics summary by service and counts good transactions by availability', () => {
    const sql = sloSummarySql('sm', 'otel', 'otel_traces', SLO);
    expect(sql).toContain("ServiceName = 'checkout'");
    expect(sql).toContain('otel_metrics_histogram');
    expect(sql).toContain("'STATUS_CODE_ERROR'");
    expect(sql).toContain('good_1h');
    expect(sql).toContain('total_6h');
    expect(sql).toContain('INTERVAL 5 MINUTE');
  });

  it('reads latency good counts from the buckets at or under the threshold, escaping names', () => {
    const sql = sloSummarySql('sm', 'otel', 'otel_traces', LATENCY);
    expect(sql).toContain('ExplicitBounds[i] <= 500');
    expect(sql).toContain('SPAN_KIND_SERVER');
    expect(sql).toContain("GET /it\\'s");
  });

  it('falls back to raw spans with the threshold in nanoseconds', () => {
    const sql = sloSummarySql('raw', 'otel', 'otel_traces', LATENCY);
    expect(sql).toContain('otel_traces');
    expect(sql).toContain('Duration <= 500000000');
    expect(sql).toContain("SpanName = 'GET /it\\'s'");
    expect(sloSummarySql('raw', 'otel', 'otel_traces', SLO)).toContain("StatusCode = 'Error'");
  });

  it('buckets the sparkline by 5 minutes up to a day and by an hour beyond', () => {
    expect(sloSparkSql('raw', 'otel', 'otel_traces', { ...SLO, windowHours: 24 })).toContain('INTERVAL 300 SECOND');
    expect(sloSparkSql('raw', 'otel', 'otel_traces', SLO)).toContain('INTERVAL 3600 SECOND');
    expect(sloSparkSql('sm', 'otel', 'otel_traces', SLO)).toContain('INTERVAL 3600 SECOND');
  });

  it('burn-rate SQL takes the smaller of the two windows over the budget', () => {
    const sql = sloBurnRateSql('otel', LATENCY, { longMinutes: 60, shortMinutes: 5 });
    expect(sql).toContain('least(badLong / totalLong, badShort / totalShort) / 0.005');
    expect(sql).toContain('toIntervalSecond(3600)');
    expect(sql).toContain('toIntervalSecond(300)');
    expect(sql).toContain('Duration > 500000000');
    expect(sql).toContain("ServiceName = 'checkout'");
    expect(sql).toContain('AS service');
  });
});

describe('burn-rate alert', () => {
  it('builds a Grafana rule labelled with the service and the burn SQL', () => {
    const rule = buildRule(burnRateParams(SLO), { datasourceUid: 'ds1', database: 'otel' }) as unknown as {
      title: string;
      labels: Record<string, string>;
      annotations: Record<string, string>;
      data: Array<{ model: { rawSql?: string; conditions?: Array<{ evaluator: { params: number[] } }> } }>;
    };
    expect(rule.title).toBe('SLO burn rate | Checkout availability');
    expect(rule.labels).toMatchObject({ apm: 'true', apm_service: 'checkout', apm_kind: 'apm.slo_burn_rate' });
    expect(rule.data[0].model.rawSql).toContain('least(badLong');
    expect(rule.data[2].model.conditions?.[0].evaluator.params).toEqual([14.4]);
    expect(JSON.parse(rule.annotations.apm_params).slo.slo.id).toBe('slo_1');
    expect(rule.annotations.summary).toContain('14.4x');
  });

  it('finds the existing rule of an SLO by its id', () => {
    const rules = [{ uid: 'r1', title: 't', paused: false, group: 'g', params: burnRateParams(SLO) }];
    expect(findBurnRateRule(rules, 'slo_1')?.uid).toBe('r1');
    expect(findBurnRateRule(rules, 'other')).toBeUndefined();
  });
});

describe('SLOs in the settings', () => {
  beforeEach(() => fetch.mockReset());

  it('saves the SLOs next to the other APM settings and reads them back', async () => {
    const stored = { enabled: true, pinned: true, jsonData: { apm: { maxServices: 20 }, dataViews: [] } };
    fetch.mockReturnValueOnce(of({ data: stored })).mockReturnValueOnce(of({ data: {} }));
    await saveApmSettings({ slos: [SLO, LATENCY] });
    const posted = fetch.mock.calls[1][0].data.jsonData;
    expect(posted.apm.maxServices).toBe(20);
    expect(posted.dataViews).toEqual([]);
    expect(readSlos(JSON.parse(JSON.stringify(posted.apm.slos)))).toEqual([SLO, LATENCY]);
  });

  it('drops malformed entries and fills the optional fields', () => {
    const bare: Partial<Slo> = { ...SLO };
    delete bare.transactionType;
    delete bare.transactionName;
    expect(readSlos([bare, { id: 'x' }, null, 'str'])).toEqual([SLO]);
    expect(readSlos(undefined)).toEqual([]);
  });

  it('lists the SLOs of one service', () => {
    expect(slosOfService([SLO, { ...LATENCY, service: 'cart' }], 'cart').map((s) => s.id)).toEqual(['slo_2']);
    expect(slosOfService(undefined, 'cart')).toEqual([]);
  });
});
