/** What the span flyout derives from a span's attributes (APM-WATERFALL-04): statement, HTTP line, dependency. */
import { KeyValue } from '../../contracts/trace';

/** Attribute keys per fact; the new semconv name first, the old one second. */
const KEYS = {
  dbStatement: ['db.query.text', 'db.statement'],
  dbName: ['db.namespace', 'db.name'],
  dbSystem: ['db.system.name', 'db.system'],
  httpMethod: ['http.request.method', 'http.method'],
  httpUrl: ['url.full', 'http.url'],
  peerService: ['peer.service'],
  serverAddress: ['server.address', 'net.peer.name', 'network.peer.address'],
  serverPort: ['server.port', 'net.peer.port'],
  messagingSystem: ['messaging.system'],
  messagingDestination: ['messaging.destination.name', 'messaging.destination'],
  rpcService: ['rpc.service'],
} as const;

export interface SpanFacts {
  dbStatement: string;
  httpLine: string;
  /** The dependency a client span calls (Dependencies page key), '' for other spans. */
  dependency: string;
}

export function attr(pairs: KeyValue[], keys: readonly string[]): string {
  for (const key of keys) {
    const hit = pairs.find((p) => p.key === key && p.value !== '');
    if (hit) {
      return hit.value;
    }
  }
  return '';
}

export function spanFacts(attrs: KeyValue[], kind: string): SpanFacts {
  const method = attr(attrs, KEYS.httpMethod);
  const url = attr(attrs, KEYS.httpUrl);
  return {
    dbStatement: attr(attrs, KEYS.dbStatement),
    httpLine: method || url ? [method, url].filter(Boolean).join(' ') : '',
    dependency: kind === 'Client' || kind === 'Producer' ? dependencyOf(attrs) : '',
  };
}

/** peer.service, else the database or broker, else host[:port] (Kibana's span.destination.service.resource). */
function dependencyOf(attrs: KeyValue[]): string {
  const peer = attr(attrs, KEYS.peerService);
  if (peer) {
    return peer;
  }
  const dbSystem = attr(attrs, KEYS.dbSystem);
  if (dbSystem) {
    return dbSystem;
  }
  const messaging = attr(attrs, KEYS.messagingSystem);
  if (messaging) {
    return messaging;
  }
  const host = attr(attrs, KEYS.serverAddress);
  const port = attr(attrs, KEYS.serverPort);
  if (host) {
    return port ? `${host}:${port}` : host;
  }
  return attr(attrs, KEYS.rpcService);
}

/** Groups flat resource attributes by their first dotted segment (`service.name` -> `service`). */
export function groupByPrefix(pairs: KeyValue[]): Array<{ group: string; items: KeyValue[] }> {
  const groups = new Map<string, KeyValue[]>();
  for (const p of pairs) {
    const group = p.key.includes('.') ? p.key.split('.')[0] : p.key;
    groups.set(group, [...(groups.get(group) ?? []), p]);
  }
  return Array.from(groups, ([group, items]) => ({ group, items })).sort((a, b) => a.group.localeCompare(b.group));
}

/** HTTP status text for the badge colour: success 2xx, warning 4xx, danger 5xx. */
export function statusSeverity(status: number): 'success' | 'warning' | 'error' | 'info' {
  if (status >= 500) {
    return 'error';
  }
  if (status >= 400) {
    return 'warning';
  }
  return status >= 200 ? 'success' : 'info';
}

/** Duration share as shown in the flyout: tiny shares read "< 0.1" instead of a misleading 0.0. */
export function formatShare(percent: number): string {
  return percent > 0 && percent < 0.05 ? '< 0.1' : percent.toFixed(1);
}

/** The first line a stack trace repeats the exception as: `Type: message`. */
function stackRepeats(stack: string, message: string): boolean {
  return message !== '' && stack.split('\n', 1)[0].includes(message);
}

/** Exception message to show under the card title: not again when the stack's first line has it. */
export function errorMessageToShow(e: { message: string; stack: string }): string {
  return stackRepeats(e.stack, e.message) ? '' : e.message;
}

/** The span's status message as a banner: not when an exception of the span already shows it. */
export function showStatusMessage(statusMessage: string, errors: Array<{ message: string }>): boolean {
  return statusMessage !== '' && !errors.some((e) => e.message !== '' && statusMessage.includes(e.message));
}
