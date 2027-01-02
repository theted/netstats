import type { Capture, Status } from '../feed/feed.ts';
import { clockTime } from '../format.ts';

/** How things stand, as far as the page knows. */
export interface Standing {
  status: Status;
  capture?: Capture;
  /** The page is shown to strangers. */
  public?: boolean;
  /** The latest snapshot's time. */
  t: number;
  /** The time the page was paused at; null while it runs. */
  pausedAt: number | null;
}

interface Words {
  /** Whether what the page shows is true right now. */
  tone: 'live' | 'waiting' | 'lost';
  state: string;
  /** What else the owner should know of the capture; empty most of the time. */
  notes: string[];
  /** Said over the globe too, as the figures alone would mislead. */
  over: string;
}

/** Says how things stand. In public mode the collector itself leaves out interfaces and reasons. */
export const words = (s: Standing): Words => {
  const c = s.capture;
  const live = s.status === 'live' || s.status === 'demo';
  const down = live && c?.down;
  const state = {
    connecting: 'Connecting to the collector',
    live: c?.iface ? `Live on ${c.iface}` : 'Live',
    lost: 'Connection lost. Trying again.',
    demo: 'Demo with made-up traffic',
  }[s.status];
  const notes = [
    c?.from && c.moved && `Moved from ${c.from} to ${c.iface} at ${clockTime(c.moved, s.t)}`,
    c?.names && !down && `No new host names: ${c.names}`,
  ];
  let over = '';
  if (s.pausedAt !== null) over = `Paused at ${new Date(s.pausedAt).toLocaleTimeString()}`;
  else if (s.status === 'lost') over = 'No word from the collector. Trying again.';
  else if (down) over = 'No traffic is being captured right now. Trying again.';
  return {
    tone: s.status === 'lost' || down ? 'lost' : live ? 'live' : 'waiting',
    state: down ? `Not capturing${s.public ? '' : `: ${c.down}`}. Trying again.` : state,
    notes: notes.filter((n): n is string => Boolean(n)),
    over,
  };
};
