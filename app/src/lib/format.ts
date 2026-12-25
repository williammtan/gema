import type { Message } from './types';

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** For the chat list: a time today, a weekday this week, otherwise a date. */
export function listTime(ts: number) {
  if (!ts) return '';
  const today = startOfDay(Date.now());
  if (ts >= today) return time.format(ts);
  if (ts >= today - 6 * 86400_000) return weekday.format(ts);
  if (new Date(ts).getFullYear() === new Date().getFullYear()) return shortDate.format(ts);
  return longDate.format(ts);
}

export function clockTime(ts: number) {
  return time.format(ts);
}

export function dayKey(ts: number) {
  return startOfDay(ts);
}

export function daySeparator(ts: number) {
  const today = startOfDay(Date.now());
  const day = startOfDay(ts);
  if (day === today) return 'Today';
  if (day === today - 86400_000) return 'Yesterday';
  if (new Date(ts).getFullYear() !== new Date().getFullYear()) return longDate.format(ts);
  return dayLabel.format(ts);
}

export function duration(seconds = 0) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fileSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** One line describing a message, for previews and quotes. */
export function describe(m: Pick<Message, 'kind' | 'text' | 'deleted' | 'media'>) {
  if (m.deleted) return 'Message deleted';
  const t = m.text?.trim();
  switch (m.kind) {
    case 'text':
      return t ?? '';
    case 'image':
      return t ? `Photo · ${t}` : 'Photo';
    case 'video':
      return t ? `Video · ${t}` : m.media?.gif ? 'GIF' : 'Video';
    case 'audio':
      return m.media?.ptt ? `Voice message · ${duration(m.media.seconds)}` : 'Audio';
    case 'document':
      return m.media?.file_name ?? 'Document';
    case 'sticker':
      return 'Sticker';
    case 'location':
      return t ? `Location · ${t}` : 'Location';
    case 'contact':
      return t ? `Contact · ${t}` : 'Contact';
    case 'poll':
      return `Poll · ${t?.split('\n')[0] ?? ''}`;
    case 'event':
      return `Event · ${t ?? ''}`;
    case 'invite':
      return `Group invite · ${t ?? ''}`;
    case 'view_once':
      return 'View once message';
    default:
      return t ?? 'Message';
  }
}

export function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
  const lettered = words.filter((w) => /^\p{L}/u.test(w));
  const use = lettered.length ? lettered : words;
  if (!use.length) return '#';
  if (use.length === 1) return use[0].slice(0, 2).toUpperCase();
  return (use[0][0] + use[1][0]).toUpperCase();
}
