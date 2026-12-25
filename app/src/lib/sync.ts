import { AppState } from 'react-native';
import { useSyncExternalStore } from 'react';

import { api, post, wsURL } from './api';
import { getConfig } from './config';
import { applyBatch, bump, countMessages, db, kvGet, kvSet, oldestTs, resetDb, setUnread } from './db';
import type { Bootstrap, Changes, Message, Status } from './types';

// Keeps the phone's copy in step with the server: a full download once, then
// only what changed, pulled whenever the live socket says there is more.

export type SyncState = { status: Status | null; online: boolean; error?: string };
let state: SyncState = { status: null, online: false };
const listeners = new Set<() => void>();
function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function useSync() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

let ws: WebSocket | null = null;
let started = false;
let retry = 0;
let pulling = false;
let pullAgain = false;

export async function startSync() {
  if (started || !getConfig()) return;
  started = true;
  AppState.addEventListener('change', (s) => {
    if (s === 'active') {
      if (!ws || ws.readyState === WebSocket.CLOSED) connect();
      void pull();
    }
  });
  try {
    if (!(await kvGet('seq'))) await bootstrap();
  } catch (e) {
    set({ error: String(e) });
  }
  connect();
}

export async function stopSync() {
  started = false;
  ws?.close();
  ws = null;
  await resetDb();
  set({ status: null, online: false, error: undefined });
}

async function bootstrap() {
  const b = await api<Bootstrap>('/api/bootstrap?per_chat=40');
  await applyBatch(b);
  await kvSet('seq', String(b.seq));
  set({ status: b.status, error: undefined });
}

async function pull() {
  if (!getConfig()) return;
  if (pulling) {
    pullAgain = true;
    return;
  }
  pulling = true;
  try {
    let since = Number((await kvGet('seq')) ?? 0);
    if (!since) return await bootstrap();
    for (;;) {
      const c = await api<Changes>(`/api/changes?since=${since}&limit=2000`);
      await applyBatch(c);
      since = c.next;
      await kvSet('seq', String(since));
      if (!c.more) break;
    }
    set({ error: undefined });
  } catch (e) {
    set({ error: String(e) });
  } finally {
    pulling = false;
    if (pullAgain) {
      pullAgain = false;
      void pull();
    }
  }
}

function connect() {
  const url = wsURL();
  if (!url || !started) return;
  ws?.close();
  const sock = new WebSocket(url);
  ws = sock;
  sock.onopen = () => {
    retry = 0;
    set({ online: true });
  };
  sock.onmessage = async (e) => {
    const msg = JSON.parse(String(e.data)) as { seq: number; status: Status };
    set({ status: msg.status });
    const local = Number((await kvGet('seq')) ?? 0);
    if (msg.seq > local) void pull();
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    set({ online: false });
    ws = null;
    const delay = Math.min(30_000, 500 * 2 ** retry++);
    setTimeout(() => AppState.currentState === 'active' && connect(), delay);
  };
}

// ---- actions ----

function newMessageID() {
  const hex = '0123456789ABCDEF';
  let id = '3EB0';
  for (let i = 0; i < 20; i++) id += hex[Math.floor(Math.random() * 16)];
  return id;
}

/** Shows the message at once, then hands it to the server. */
export async function sendText(chat: string, text: string, quotedId?: string) {
  const status = state.status;
  const m: Message = {
    chat,
    id: newMessageID(),
    sender: status?.me ?? '',
    from_me: true,
    ts: Date.now(),
    kind: 'text',
    text,
    quoted_id: quotedId,
    status: 0,
  };
  await applyBatch({ messages: [m] });
  try {
    await post('/api/send', { chat, text, quoted_id: quotedId, id: m.id });
  } catch {
    await db.runAsync(`UPDATE messages SET status = -1 WHERE chat = ? AND id = ?`, chat, m.id);
    bump();
  }
}

export async function retrySend(m: Message) {
  await db.runAsync(`DELETE FROM messages WHERE chat = ? AND id = ?`, m.chat, m.id);
  await sendText(m.chat, m.text ?? '', m.quoted_id);
}

export async function markRead(chat: string) {
  await setUnread(chat, 0);
  try {
    await post(`/api/chats/${encodeURIComponent(chat)}/read`, {});
  } catch {}
}

/** Fetches messages older than what the phone has, a page at a time. Returns how many were new. */
export async function loadOlder(chat: string, limit = 60) {
  const [before, had] = await Promise.all([oldestTs(chat), countMessages(chat)]);
  const ms = await api<Message[]>(
    `/api/chats/${encodeURIComponent(chat)}/messages?limit=${limit}${before ? `&before=${before}` : ''}`,
  );
  await applyBatch({ messages: ms });
  return (await countMessages(chat)) - had;
}

/** Fetches a chat's history back to ts, leaving no gap, so an old search result can be opened. */
export async function loadBackTo(chat: string, ts: number) {
  while ((await oldestTs(chat)) > ts) {
    if ((await loadOlder(chat, 500)) === 0) return;
  }
}
