/** One remote host, as the collector reports it. Rates are bytes per second. */
export interface Flow {
  /** Stable for as long as the host stays. Outside public mode it is the address itself. */
  id: string;
  /** Withheld in public mode. */
  ip?: string;
  lat: number;
  lon: number;
  city?: string;
  cc?: string;
  host?: string;
  proc?: string;
  proto: string;
  port: number;
  up: number;
  down: number;
  /** TCP handshake round trip in milliseconds, when one was seen. */
  rtt?: number;
}

export interface Snapshot {
  t: number;
  home: { lat: number; lon: number; city?: string };
  up: number;
  down: number;
  unlocated: number;
  /** Every host with a flow, including those left off `flows`. */
  hosts?: number;
  /** The page is shown to strangers, so addresses are withheld. */
  public?: boolean;
  flows: Flow[];
  capture?: Capture;
  /** Sent about once a second, not with every snapshot. */
  stats?: Stats;
}

/** How the collector's own work is going. In public mode it comes only while nothing is captured, and says no more. */
export interface Capture {
  /** The interface it captures on. */
  iface?: string;
  /** The one it was on before, and when it moved from there, in unix milliseconds. */
  from?: string;
  moved?: number;
  /** Why nothing is being captured. */
  down?: string;
  /** Why no host names are being learned. */
  names?: string;
}

/**
 * Running totals since the collector started, as internal/stats reports them. Sizes are bytes, rates
 * bytes per second, times unix milliseconds.
 */
export interface Stats {
  since: number;
  /** When the machine booted, where known. */
  boot?: number;
  /** Sent to and received from internet hosts. */
  up: number;
  down: number;
  peakUp: number;
  peakDown: number;
  /** Distinct remote hosts, estimated. */
  hosts: number;
  /** The capture interface's own counters since boot, LAN traffic included. Linux only; no name in public mode. */
  iface?: { name?: string; up: number; down: number };
  /** The leading countries by traffic and by hosts, in no particular order. */
  countries: { cc: string; bytes: number; hosts: number }[];
  countryCount: number;
  /** The busiest services, by traffic. */
  services: { proto: string; port: number; bytes: number }[];
  farthest?: { city?: string; cc?: string; km: number };
}

export type Status = 'connecting' | 'live' | 'lost' | 'demo';

/** The first wait before opening a refused stream again, and the longest. */
const RETRY_FIRST = 1000;
const RETRY_MOST = 30_000;
/** EventSource.CLOSED: the browser will not reconnect this one. */
const CLOSED = 2;

/**
 * Follows the collector's event stream. EventSource reconnects by itself after a drop, but gives up
 * for good when the server answers with an error, such as a proxy's 502 while the collector
 * restarts or a 503 when it is full; then this opens a new one, waiting longer each time. The stream
 * is closed while the tab is hidden, so a forgotten tab doesn't keep downloading snapshots nobody
 * sees.
 */
export const connect = (onSnapshot: (s: Snapshot) => void, onStatus: (s: Status) => void): () => void => {
  let es: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let wait = RETRY_FIRST;
  const open = () => {
    if (es) return;
    onStatus('connecting');
    const source = new EventSource('/events');
    es = source;
    source.onmessage = (e) => {
      wait = RETRY_FIRST;
      onStatus('live');
      onSnapshot(JSON.parse(e.data) as Snapshot);
    };
    source.onerror = () => {
      onStatus('lost');
      if (es !== source || source.readyState !== CLOSED) return;
      es = null;
      retry = setTimeout(open, wait);
      wait = Math.min(wait * 2, RETRY_MOST);
    };
  };
  const close = () => {
    clearTimeout(retry);
    es?.close();
    es = null;
  };
  const onVisibility = () => {
    close();
    if (!document.hidden) open();
  };
  document.addEventListener('visibilitychange', onVisibility);
  if (!document.hidden) open();
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    close();
  };
};
