import * as SQLite from 'expo-sqlite';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import type { Chat, Contact, Hit, Message, Reaction } from './types';

// The phone keeps its own copy of the chats, so every screen opens from disk
// and never waits on the network.
// Opened by initDb() before any screen renders.
export let db: SQLite.SQLiteDatabase;

let hasFTS = false;

export async function initDb() {
  db = await SQLite.openDatabaseAsync('wa.db');
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS chats (
      jid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', is_group INTEGER NOT NULL DEFAULT 0,
      last_ts INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0, muted_until INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS messages (
      chat TEXT NOT NULL, id TEXT NOT NULL, sender TEXT NOT NULL, from_me INTEGER NOT NULL, ts INTEGER NOT NULL,
      kind TEXT NOT NULL, text TEXT, quoted_id TEXT, media TEXT, status INTEGER NOT NULL DEFAULT 0,
      edited INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (chat, id)
    );
    CREATE INDEX IF NOT EXISTS messages_chat_ts ON messages(chat, ts);
    CREATE TABLE IF NOT EXISTS contacts (jid TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reactions (
      chat TEXT NOT NULL, msg_id TEXT NOT NULL, sender TEXT NOT NULL, emoji TEXT NOT NULL, ts INTEGER NOT NULL,
      PRIMARY KEY (chat, msg_id, sender)
    );
  `);
  try {
    await db.execAsync(`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(text, content='messages', content_rowid='rowid', tokenize='trigram');
      CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF text ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
        INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
      END;
    `);
    hasFTS = true;
  } catch (e) {
    console.warn('full-text search unavailable, falling back to LIKE', e);
  }
}

export async function resetDb() {
  await db.execAsync(`DELETE FROM kv; DELETE FROM chats; DELETE FROM messages; DELETE FROM contacts; DELETE FROM reactions;`);
  if (hasFTS) await db.execAsync(`INSERT INTO messages_fts(messages_fts) VALUES ('rebuild');`);
  bump();
}

// ---- change notifications: screens re-read when the version moves ----

let version = 0;
const listeners = new Set<() => void>();
export function bump() {
  version++;
  listeners.forEach((l) => l());
}
export function useDbVersion() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
}

// ---- key/value ----

export async function kvGet(k: string) {
  const row = await db.getFirstAsync<{ v: string }>(`SELECT v FROM kv WHERE k = ?`, k);
  return row?.v ?? null;
}
export async function kvSet(k: string, v: string) {
  await db.runAsync(`INSERT INTO kv(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, k, v);
}

// ---- writes ----

export async function applyBatch(b: {
  chats?: Chat[];
  messages?: Message[];
  contacts?: Contact[];
  reactions?: Reaction[];
}) {
  if (!b.chats?.length && !b.messages?.length && !b.contacts?.length && !b.reactions?.length) return;
  await inTransaction(async (tx) => {
    if (b.contacts?.length) {
      const st = await tx.prepareAsync(
        `INSERT INTO contacts(jid, name) VALUES (?, ?) ON CONFLICT(jid) DO UPDATE SET name = excluded.name`,
      );
      try {
        for (const c of b.contacts) await st.executeAsync([c.jid, c.name]);
      } finally {
        await st.finalizeAsync();
      }
    }
    if (b.chats?.length) {
      const st = await tx.prepareAsync(
        `INSERT INTO chats(jid, name, is_group, last_ts, unread, archived, pinned, muted_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(jid) DO UPDATE SET name = excluded.name, is_group = excluded.is_group,
           last_ts = max(chats.last_ts, excluded.last_ts), unread = excluded.unread, archived = excluded.archived,
           pinned = excluded.pinned, muted_until = excluded.muted_until`,
      );
      try {
        for (const c of b.chats)
          await st.executeAsync([c.jid, c.name, +c.is_group, c.last_ts, c.unread, +c.archived, +c.pinned, c.muted_until]);
      } finally {
        await st.finalizeAsync();
      }
    }
    if (b.messages?.length) {
      const st = await tx.prepareAsync(
        `INSERT INTO messages(chat, id, sender, from_me, ts, kind, text, quoted_id, media, status, edited, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(chat, id) DO UPDATE SET sender = excluded.sender, ts = excluded.ts, kind = excluded.kind,
           text = excluded.text, quoted_id = excluded.quoted_id, media = excluded.media,
           status = CASE WHEN excluded.status < 0 THEN excluded.status ELSE max(messages.status, excluded.status) END,
           edited = excluded.edited, deleted = excluded.deleted`,
      );
      const bumpChat = await tx.prepareAsync(`UPDATE chats SET last_ts = max(last_ts, ?) WHERE jid = ?`);
      try {
        for (const m of b.messages) {
          await st.executeAsync([
            m.chat, m.id, m.sender, +m.from_me, m.ts, m.kind, m.text ?? null, m.quoted_id ?? null,
            m.media ? JSON.stringify(m.media) : null, m.status, +!!m.edited, +!!m.deleted,
          ]);
          await bumpChat.executeAsync([m.ts, m.chat]);
        }
      } finally {
        await st.finalizeAsync();
        await bumpChat.finalizeAsync();
      }
    }
    if (b.reactions?.length) {
      const st = await tx.prepareAsync(
        `INSERT INTO reactions(chat, msg_id, sender, emoji, ts) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(chat, msg_id, sender) DO UPDATE SET emoji = excluded.emoji, ts = excluded.ts`,
      );
      try {
        for (const r of b.reactions) await st.executeAsync([r.chat, r.msg_id, r.sender, r.emoji, r.ts]);
      } finally {
        await st.finalizeAsync();
      }
    }
  });
  bump();
}

// Exclusive transactions keep other queries out on iOS; the web build lacks them.
async function inTransaction(fn: (tx: SQLite.SQLiteDatabase) => Promise<void>) {
  if (Platform.OS === 'web') return db.withTransactionAsync(() => fn(db));
  return db.withExclusiveTransactionAsync((tx) => fn(tx));
}

export async function setUnread(chat: string, n: number) {
  await db.runAsync(`UPDATE chats SET unread = ? WHERE jid = ?`, n, chat);
  bump();
}

// ---- reads ----

type MessageRow = Omit<Message, 'from_me' | 'media' | 'edited' | 'deleted'> & {
  from_me: number;
  media: string | null;
  edited: number;
  deleted: number;
};

function toMessage(r: MessageRow): Message {
  return {
    ...r,
    text: r.text ?? undefined,
    quoted_id: r.quoted_id ?? undefined,
    from_me: !!r.from_me,
    edited: !!r.edited,
    deleted: !!r.deleted,
    media: r.media ? JSON.parse(r.media) : undefined,
  };
}

export type ChatListItem = Chat & {
  title: string;
  preview?: Pick<Message, 'kind' | 'text' | 'from_me' | 'deleted' | 'sender' | 'status'> & { media?: Message['media'] };
};

export async function listChats(archived = false): Promise<ChatListItem[]> {
  const rows = await db.getAllAsync<any>(
    `SELECT c.*, coalesce(nullif(c.name, ''), ct.name, '') AS title,
       m.kind AS p_kind, m.text AS p_text, m.from_me AS p_from_me, m.deleted AS p_deleted,
       m.sender AS p_sender, m.status AS p_status, m.media AS p_media
     FROM chats c
     LEFT JOIN contacts ct ON ct.jid = c.jid
     LEFT JOIN messages m ON m.rowid = (SELECT rowid FROM messages WHERE chat = c.jid ORDER BY ts DESC LIMIT 1)
     WHERE c.last_ts > 0 AND c.archived = ?
     ORDER BY c.pinned DESC, c.last_ts DESC`,
    +archived,
  );
  return rows.map((r) => ({
    jid: r.jid,
    name: r.name,
    title: r.title || phoneOf(r.jid),
    is_group: !!r.is_group,
    last_ts: r.last_ts,
    unread: r.unread,
    archived: !!r.archived,
    pinned: !!r.pinned,
    muted_until: r.muted_until,
    preview: r.p_kind
      ? {
          kind: r.p_kind,
          text: r.p_text ?? undefined,
          from_me: !!r.p_from_me,
          deleted: !!r.p_deleted,
          sender: r.p_sender,
          status: r.p_status,
          media: r.p_media ? JSON.parse(r.p_media) : undefined,
        }
      : undefined,
  }));
}

export async function countArchived() {
  const r = await db.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM chats WHERE archived = 1 AND last_ts > 0`);
  return r?.n ?? 0;
}

export async function getChat(jid: string) {
  const r = await db.getFirstAsync<any>(
    `SELECT c.*, coalesce(nullif(c.name, ''), ct.name, '') AS title FROM chats c LEFT JOIN contacts ct ON ct.jid = c.jid WHERE c.jid = ?`,
    jid,
  );
  if (!r) return null;
  return { ...r, title: r.title || phoneOf(jid), is_group: !!r.is_group } as Chat & { title: string };
}

/** The newest `limit` messages of a chat, oldest first. */
export async function chatMessages(chat: string, limit: number) {
  const rows = await db.getAllAsync<MessageRow>(
    `SELECT * FROM (SELECT * FROM messages WHERE chat = ? ORDER BY ts DESC LIMIT ?) ORDER BY ts ASC`,
    chat,
    limit,
  );
  return rows.map(toMessage);
}

export async function countMessages(chat: string) {
  const r = await db.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM messages WHERE chat = ?`, chat);
  return r?.n ?? 0;
}

export async function oldestTs(chat: string) {
  const r = await db.getFirstAsync<{ ts: number | null }>(`SELECT min(ts) AS ts FROM messages WHERE chat = ?`, chat);
  return r?.ts ?? 0;
}

export async function messagesByIds(chat: string, ids: string[]) {
  if (!ids.length) return new Map<string, Message>();
  const rows = await db.getAllAsync<MessageRow>(
    `SELECT * FROM messages WHERE chat = ? AND id IN (${ids.map(() => '?').join(',')})`,
    chat,
    ...ids,
  );
  return new Map(rows.map((r) => [r.id, toMessage(r)]));
}

export async function chatReactions(chat: string) {
  const rows = await db.getAllAsync<Reaction>(`SELECT * FROM reactions WHERE chat = ? AND emoji != ''`, chat);
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(r.msg_id, [...(by.get(r.msg_id) ?? []), r.emoji]);
  return by;
}

export async function contactNames() {
  const rows = await db.getAllAsync<Contact>(`SELECT jid, name FROM contacts`);
  return new Map(rows.map((r) => [r.jid, r.name]));
}

/** Messages on this phone that contain q, newest first. */
export async function searchLocal(q: string, limit = 50): Promise<Hit[]> {
  q = q.trim();
  if (!q) return [];
  let rows: MessageRow[];
  if (hasFTS && [...q].length >= 3) {
    rows = await db.getAllAsync<MessageRow>(
      `SELECT * FROM messages WHERE deleted = 0 AND rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)
       ORDER BY ts DESC LIMIT ?`,
      `"${q.replace(/"/g, '""')}"`,
      limit,
    );
  } else {
    rows = await db.getAllAsync<MessageRow>(
      `SELECT * FROM messages WHERE deleted = 0 AND text LIKE ? ESCAPE '\\' ORDER BY ts DESC LIMIT ?`,
      `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`,
      limit,
    );
  }
  return rows.map((r) => ({ ...toMessage(r), snippet: snippetOf(r.text ?? '', q) }));
}

export function snippetOf(text: string, q: string, width = 90) {
  if (text.length <= width) return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  let start = Math.max(0, i - Math.floor(width / 3));
  const end = Math.min(text.length, start + width);
  start = Math.max(0, end - width);
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

export function phoneOf(jid: string) {
  const user = jid.split('@')[0];
  return /^\d+$/.test(user) ? '+' + user : user;
}
