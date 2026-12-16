/**
 * Span / transaction flyout (APM-WATERFALL-04): right overlay at half the window width with name,
 * service, dependency and transaction links, duration share, statement or HTTP line, the span's
 * exceptions (APM-WATERFALL-05), a Metadata tab and, when a logs view is set, a Logs tab.
 */
import React, { useContext, useMemo } from 'react';
import { css } from '@emotion/css';
import { dateTime, GrafanaTheme2, TimeRange } from '@grafana/data';
import { Alert, Badge, CollapsableSection, Drawer, LinkButton, Tab, TabsBar, useStyles2 } from '@grafana/ui';
import { Link, useLocation } from 'react-router-dom';
import { DataViewContext } from '../../../components/App/App';
import { prefixRoute } from '../../../utils/utils.routing';
import { useApm } from '../../ApmContext';
import { APM_ROUTE, APM_URL } from '../../constants';
import { SpanDetail, spanDetailQuery, spanLogsQuery, TraceError } from '../../contracts/trace';
import { useContract } from '../../contracts/useContract';
import { formatDuration } from '../../format';
import { traceDiscoverUrl } from '../../handoff';
import { resolveApmSettings, useApmSettings } from '../../settings';
import { viewErrorLink, withParam } from './links';
import { groupByPrefix, spanFacts, statusSeverity } from './spanInfo';
import { WaterfallRow } from './tree';

export const FLYOUT_TABS = ['metadata', 'logs'] as const;
type FlyoutTab = (typeof FLYOUT_TABS)[number];

/** Logs are searched this long around the span (the exporter's clocks and batching differ by seconds). */
const LOG_PADDING_MS = 60_000;

interface Props {
  traceId: string;
  row: WaterfallRow;
  /** The transaction the span belongs to (itself for a transaction). */
  transaction: WaterfallRow | undefined;
  traceDurationUs: number;
  errors: TraceError[];
  onClose: () => void;
}

export function SpanFlyout({ traceId, row, transaction, traceDurationUs, errors, onClose }: Props) {
  const styles = useStyles2(getStyles);
  const { config, database, search, view } = useApm();
  const location = useLocation();
  const { views } = useContext(DataViewContext);
  const settings = useApmSettings();
  const { logsView } = useMemo(() => resolveApmSettings(settings, views), [settings, views]);
  const tab: FlyoutTab = search.get(APM_URL.flyoutTab) === 'logs' && logsView ? 'logs' : 'metadata';
  const detail = useContract(
    spanDetailQuery({ database, tracesTable: config.logsTable, traceId, spanId: row.id }),
    config.datasourceUid,
    search.timeRange
  );
  const facts = useMemo(() => spanFacts(detail.data?.spanAttributes ?? [], row.kind), [detail.data, row.kind]);
  const spanErrors = errors.filter((e) => e.spanId === row.id);
  const startMs = row.timestampUs / 1000;
  const traceRange = useMemo(() => rangeAround(startMs, row.durationUs / 1000), [startMs, row.durationUs]);
  const share = transaction && transaction.durationUs > 0 ? (row.durationUs / transaction.durationUs) * 100 : undefined;
  const title = row.isTransaction ? 'Transaction details' : 'Span details';

  return (
    <Drawer title={title} subtitle={row.name} onClose={onClose} size="lg">
      <div data-testid="apm-span-flyout" className={styles.body}>
        <div className={styles.actions}>
          <LinkButton size="sm" variant="secondary" icon="compass" href={traceDiscoverUrl(view, traceRange, traceId, row.id)}>
            Open in Discover
          </LinkButton>
        </div>
        <dl className={styles.facts}>
          <Fact label="Name">{row.name}</Fact>
          <Fact label="Service">
            <Link to={{ pathname: prefixRoute(`${APM_ROUTE}/services/${encodeURIComponent(row.service)}/overview`), search: location.search }}>
              {row.service}
            </Link>
          </Fact>
          {facts.dependency && (
            <Fact label="Dependency">
              <Link to={{ pathname: prefixRoute(`${APM_ROUTE}/dependencies`), search: withParam(location.search, APM_URL.dependency, facts.dependency) }}>
                {facts.dependency}
              </Link>
            </Fact>
          )}
          {transaction && !row.isTransaction && (
            <Fact label="Transaction">
              <Link
                to={{
                  pathname: prefixRoute(`${APM_ROUTE}/services/${encodeURIComponent(transaction.service)}/transactions/view`),
                  search: withParam(location.search, APM_URL.transactionName, transaction.name),
                }}
              >
                {transaction.name}
              </Link>
            </Fact>
          )}
          <Fact label="Duration">
            {formatDuration(row.durationUs / 1000)}
            {share !== undefined && !row.isTransaction && ` (${share.toFixed(1)}% of transaction)`}
            {traceDurationUs > 0 && row.isTransaction && ` (${((row.durationUs / traceDurationUs) * 100).toFixed(1)}% of trace)`}
          </Fact>
          <Fact label="Started">{dateTime(startMs).format('YYYY-MM-DD HH:mm:ss.SSS')}</Fact>
          <Fact label="Result">
            {row.httpStatus > 0 && <Badge color={severityColor(row.httpStatus)} text={String(row.httpStatus)} />}{' '}
            {row.outcome === 'failure' ? <Badge color="red" text="failure" /> : <Badge color="green" text="success" />}
            {row.spanSubtype && <Badge color="blue" text={row.spanSubtype} className={styles.chip} />}
          </Fact>
          {(row.outgoingLinks > 0 || (detail.data?.incomingLinks ?? 0) > 0) && (
            <Fact label="Span links">
              {row.outgoingLinks} outgoing, {detail.data?.incomingLinks ?? 0} incoming
            </Fact>
          )}
        </dl>
        {facts.httpLine && <code className={styles.code}>{facts.httpLine}</code>}
        {facts.dbStatement && (
          <div>
            <div className={styles.heading}>Database statement</div>
            <pre className={styles.pre} data-testid="apm-span-statement">
              {facts.dbStatement}
            </pre>
          </div>
        )}
        {detail.data?.statusMessage && <Alert severity="warning" title={detail.data.statusMessage} />}
        {spanErrors.length > 0 && <SpanErrors errors={spanErrors} service={row.service} traceId={traceId} spanId={row.id} search={location.search} />}
        <TabsBar>
          <Tab label="Metadata" active={tab === 'metadata'} onChangeTab={() => search.setApm({ [APM_URL.flyoutTab]: undefined })} />
          {logsView && <Tab label="Logs" active={tab === 'logs'} onChangeTab={() => search.setApm({ [APM_URL.flyoutTab]: 'logs' })} />}
        </TabsBar>
        {tab === 'metadata' && <Metadata detail={detail.data} loading={detail.loading} error={detail.error} />}
        {tab === 'logs' && logsView && (
          <SpanLogs
            database={logsView.database}
            table={logsView.logsTable}
            datasourceUid={logsView.datasourceUid}
            traceId={traceId}
            spanId={row.id}
            fromMs={startMs - LOG_PADDING_MS}
            toMs={startMs + row.durationUs / 1000 + LOG_PADDING_MS}
            timeRange={search.timeRange}
          />
        )}
      </div>
    </Drawer>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  const styles = useStyles2(getStyles);
  return (
    <>
      <dt className={styles.dt}>{label}</dt>
      <dd className={styles.dd}>{children}</dd>
    </>
  );
}

function SpanErrors({ errors, service, traceId, spanId, search }: { errors: TraceError[]; service: string; traceId: string; spanId: string; search: string }) {
  const styles = useStyles2(getStyles);
  return (
    <div data-testid="apm-span-errors">
      <div className={styles.heading}>
        {errors.length} {errors.length === 1 ? 'error' : 'errors'}
        <Link className={styles.viewError} to={viewErrorLink(service, traceId, spanId, search)}>
          View error
        </Link>
      </div>
      {errors.map((e, i) => (
        <Alert key={`${e.timestampUs}-${i}`} severity="error" title={e.type || 'Error'}>
          {e.message}
          {e.stack && <pre className={styles.pre}>{e.stack}</pre>}
        </Alert>
      ))}
    </div>
  );
}

function Metadata({ detail, loading, error }: { detail: SpanDetail | null | undefined; loading: boolean; error: string | undefined }) {
  const styles = useStyles2(getStyles);
  if (error) {
    return <Alert severity="error" title="Span details could not be loaded">{error}</Alert>;
  }
  if (!detail) {
    return <div className={styles.muted}>{loading ? 'Loading…' : 'No details found for this span.'}</div>;
  }
  const sections = [
    { group: 'span attributes', items: detail.spanAttributes },
    ...groupByPrefix(detail.resourceAttributes),
    { group: 'scope', items: [{ key: 'scope.name', value: detail.scope }] },
  ].filter((s) => s.items.length > 0);
  return (
    <div data-testid="apm-span-metadata">
      {sections.map((s) => (
        <CollapsableSection key={s.group} label={s.group} isOpen={s.group === 'span attributes' || s.group === 'service'}>
          <table className={styles.table}>
            <tbody>
              {s.items.map((p) => (
                <tr key={p.key}>
                  <th>{p.key}</th>
                  <td>{p.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CollapsableSection>
      ))}
    </div>
  );
}

export interface LogsProps {
  database: string;
  table: string;
  datasourceUid: string;
  traceId: string;
  spanId: string;
  fromMs: number;
  toMs: number;
  timeRange: TimeRange;
}

/** Logs of a trace (spanId '') or of one span, from the logs view. */
export function SpanLogs(p: LogsProps) {
  const styles = useStyles2(getStyles);
  const logs = useContract(
    spanLogsQuery({ database: p.database, logsTable: p.table, traceId: p.traceId, spanId: p.spanId, fromMs: p.fromMs, toMs: p.toMs }),
    p.datasourceUid,
    p.timeRange
  );
  if (logs.error) {
    return <Alert severity="error" title="Logs could not be loaded">{logs.error}</Alert>;
  }
  if (!logs.data) {
    return <div className={styles.muted}>Loading…</div>;
  }
  if (logs.data.length === 0) {
    return <div className={styles.muted}>No logs for this span.</div>;
  }
  return (
    <table className={styles.table} data-testid="apm-span-logs">
      <tbody>
        {logs.data.map((l, i) => (
          <tr key={`${l.timestampMs}-${i}`}>
            <th>{dateTime(l.timestampMs).format('HH:mm:ss.SSS')}</th>
            <td>
              {l.severity && <Badge color={l.severity.toLowerCase().startsWith('err') ? 'red' : 'blue'} text={l.severity} />} {l.body}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function severityColor(status: number) {
  const s = statusSeverity(status);
  return s === 'error' ? 'red' : s === 'warning' ? 'orange' : s === 'success' ? 'green' : 'blue';
}

/** A range around the span for Discover: the trace's spans all fall within a minute either side. */
function rangeAround(startMs: number, durationMs: number): TimeRange {
  const from = dateTime(startMs - LOG_PADDING_MS);
  const to = dateTime(startMs + durationMs + LOG_PADDING_MS);
  return { from, to, raw: { from, to } };
}

function getStyles(theme: GrafanaTheme2) {
  return {
    body: css({ display: 'flex', flexDirection: 'column', gap: theme.spacing(2) }),
    actions: css({ display: 'flex', gap: theme.spacing(1) }),
    facts: css({ display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: theme.spacing(2), rowGap: theme.spacing(0.5), margin: 0 }),
    dt: css({ color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightRegular }),
    dd: css({ margin: 0, wordBreak: 'break-word' }),
    chip: css({ marginLeft: theme.spacing(0.5) }),
    heading: css({ fontWeight: theme.typography.fontWeightMedium, marginBottom: theme.spacing(0.5) }),
    viewError: css({ marginLeft: theme.spacing(2), fontWeight: theme.typography.fontWeightRegular }),
    code: css({ display: 'block', padding: theme.spacing(0.5, 1), background: theme.colors.background.secondary }),
    pre: css({ margin: 0, padding: theme.spacing(1), background: theme.colors.background.secondary, whiteSpace: 'pre-wrap', fontSize: theme.typography.bodySmall.fontSize, maxHeight: 280, overflow: 'auto' }),
    muted: css({ color: theme.colors.text.secondary, padding: theme.spacing(1, 0) }),
    table: css({
      width: '100%',
      borderCollapse: 'collapse',
      'th, td': { textAlign: 'left', verticalAlign: 'top', padding: theme.spacing(0.25, 1), wordBreak: 'break-word', fontSize: theme.typography.bodySmall.fontSize },
      th: { width: '38%', fontWeight: theme.typography.fontWeightMedium, color: theme.colors.text.secondary },
    }),
  };
}
