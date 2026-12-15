/**
 * Runs one APM contract: SQL from a contract builder, rows through `runQueryRows` (so Observe's
 * diagnostics drawer, tracing and abort-on-unmount cover APM), mapped by the contract.
 *
 * A contract is data, not a component (APM build plan, Code style): `build(state) -> ContractQuery`.
 * Components never build SQL.
 */
import { useEffect, useState } from 'react';
import { TimeRange } from '@grafana/data';
import { runQueryRows } from '../../data/runQuery';
import { errMsg } from '../../errMsg';
import { SpanSource } from '../sql/source';

export type Row = Record<string, unknown>;

export interface ContractQuery<T> {
  /** Spec id, e.g. 'DC-INV-01'; used as the request refId in diagnostics. */
  id: string;
  /** The source the request was built for (shown in the panel's info tooltip). */
  source: SpanSource;
  sql: string;
  map: (rows: Row[]) => T;
}

export interface ContractState<T> {
  data: T | undefined;
  loading: boolean;
  error: string | undefined;
  source: SpanSource | undefined;
}

/**
 * Runs `query` whenever its SQL or the range changes; null = nothing to run yet. While a new
 * request runs the previous data stays (Observe shows stale data dimmed, never an empty pane).
 */
export function useContract<T>(
  query: ContractQuery<T> | null,
  datasourceUid: string,
  timeRange: TimeRange,
  refreshNonce = 0
): ContractState<T> {
  const [state, setState] = useState<ContractState<T>>({ data: undefined, loading: false, error: undefined, source: undefined });
  const sql = query?.sql;
  const from = timeRange.from.valueOf();
  const to = timeRange.to.valueOf();
  useEffect(() => {
    if (!query || !datasourceUid) {
      return undefined;
    }
    const abort = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState((s) => ({ ...s, loading: true, error: undefined }));
    runQueryRows({ datasourceUid, sql: query.sql, timeRange, op: 'apm', refId: query.id, signal: abort.signal })
      .then((rows) => {
        if (!abort.signal.aborted) {
          setState({ data: query.map(rows), loading: false, error: undefined, source: query.source });
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) {
          setState((s) => ({ ...s, loading: false, error: errMsg(e) }));
        }
      });
    return () => abort.abort();
    // The SQL text and the range identify the request; `query` is rebuilt every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sql, datasourceUid, from, to, refreshNonce]);
  return state;
}
