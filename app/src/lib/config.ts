import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';

// Where the server is and the token to reach it, kept in the iOS keychain.
export type Config = { url: string; token: string };

const KEY = 'server';
let current: Config | null = null;
const listeners = new Set<() => void>();

export async function loadConfig() {
  const raw = await SecureStore.getItemAsync(KEY);
  current = raw ? (JSON.parse(raw) as Config) : null;
  listeners.forEach((l) => l());
  return current;
}

export async function saveConfig(c: Config | null) {
  if (c) {
    c = { url: c.url.trim().replace(/\/+$/, ''), token: c.token.trim() };
    await SecureStore.setItemAsync(KEY, JSON.stringify(c));
  } else {
    await SecureStore.deleteItemAsync(KEY);
  }
  current = c;
  listeners.forEach((l) => l());
}

export function getConfig() {
  return current;
}

export function useConfig() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Reads a connection code: JSON {"url", "token"} as printed by the server. */
export function parseConnectCode(text: string): Config | null {
  try {
    const v = JSON.parse(text);
    if (typeof v.url === 'string' && typeof v.token === 'string' && /^https?:\/\//.test(v.url)) {
      return { url: v.url, token: v.token };
    }
  } catch {}
  return null;
}
