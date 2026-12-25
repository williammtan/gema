import { getConfig } from './config';

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const c = getConfig();
  if (!c) throw new Error('Not connected to a server');
  const res = await fetch(c.url + path, {
    ...init,
    headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).trim()}`);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function post<T>(path: string, body: unknown) {
  return api<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

/** An image source for a message's full media, fetched through the server. */
export function mediaSource(chat: string, id: string) {
  const c = getConfig();
  if (!c) return undefined;
  return {
    uri: `${c.url}/api/media/${encodeURIComponent(chat)}/${encodeURIComponent(id)}`,
    headers: { Authorization: `Bearer ${c.token}` },
    cacheKey: `${chat}/${id}`,
  };
}

export function wsURL() {
  const c = getConfig();
  if (!c) return null;
  return c.url.replace(/^http/, 'ws') + `/api/ws?token=${encodeURIComponent(c.token)}`;
}
