import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from './avatar';
import { ChatRow } from './chat-row';
import { api } from '@/lib/api';
import { type ChatListItem, contactNames, countArchived, listChats, phoneOf, searchLocal, useDbVersion } from '@/lib/db';
import { describe, listTime } from '@/lib/format';
import { type, useTheme } from '@/lib/theme';
import type { Hit } from '@/lib/types';

type Item =
  | { kind: 'chat'; chat: ChatListItem }
  | { kind: 'archived'; count: number }
  | { kind: 'header'; title: string }
  | { kind: 'hit'; hit: Hit; title: string };

/** The chat list, which becomes search results while there is a query. */
export function ChatList({ archived = false, query = '', header }: { archived?: boolean; query?: string; header?: React.ReactNode }) {
  const t = useTheme();
  const v = useDbVersion();
  const [chats, setChats] = useState<ChatListItem[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [archivedCount, setArchivedCount] = useState(0);
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: '', hits: [] });

  useEffect(() => {
    let live = true;
    void Promise.all([listChats(archived), contactNames(), archived ? 0 : countArchived()]).then(([c, n, a]) => {
      if (!live) return;
      setChats(c);
      setNames(n);
      setArchivedCount(a);
    });
    return () => {
      live = false;
    };
  }, [v, archived]);

  // Search this phone first, instantly; then merge in the server's results.
  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let live = true;
    void searchLocal(q).then((hits) => live && setFound({ q, hits }));
    const timer = setTimeout(() => {
      api<Hit[]>(`/api/search?q=${encodeURIComponent(q)}&limit=100`)
        .then((remote) => {
          if (!live) return;
          setFound((prev) => {
            const local = prev.q === q ? prev.hits : [];
            const seen = new Set(local.map((h) => h.chat + h.id));
            return { q, hits: [...local, ...remote.filter((h) => !seen.has(h.chat + h.id))].sort((a, b) => b.ts - a.ts) };
          });
        })
        .catch(() => {});
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  const hits = useMemo(() => (found.q === query.trim() ? found.hits : []), [found, query]);
  const titles = useMemo(() => new Map(chats.map((c) => [c.jid, c.title])), [chats]);

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const list: Item[] = chats.map((chat) => ({ kind: 'chat', chat }));
      if (archivedCount > 0) list.unshift({ kind: 'archived', count: archivedCount });
      return list;
    }
    const matching = chats.filter((c) => c.title.toLowerCase().includes(q) || c.jid.includes(q));
    const out: Item[] = [];
    if (matching.length) {
      out.push({ kind: 'header', title: 'Chats' });
      out.push(...matching.slice(0, 8).map((chat) => ({ kind: 'chat' as const, chat })));
    }
    if (hits.length) {
      out.push({ kind: 'header', title: 'Messages' });
      out.push(...hits.map((hit) => ({ kind: 'hit' as const, hit, title: titles.get(hit.chat) ?? names.get(hit.chat) ?? phoneOf(hit.chat) })));
    }
    return out;
  }, [chats, hits, query, archivedCount, titles, names]);

  const open = useCallback((jid: string) => router.push({ pathname: '/chat/[jid]', params: { jid } }), []);

  const renderItem = useCallback(
    ({ item }: { item: Item }) => {
      switch (item.kind) {
        case 'chat': {
          const p = item.chat.preview;
          const sender = p && !p.from_me ? (names.get(p.sender) ?? phoneOf(p.sender)) : undefined;
          return <ChatRow chat={item.chat} senderName={sender} onPress={open} />;
        }
        case 'archived':
          return (
            <Pressable onPress={() => router.push('/archived')} style={styles.archived}>
              <Text style={[type.callout, { color: t.secondary }]}>Archived</Text>
              <Text style={[type.callout, { color: t.tertiary }]}>{item.count}</Text>
            </Pressable>
          );
        case 'header':
          return <Text style={[type.caption, styles.header, { color: t.secondary }]}>{item.title.toUpperCase()}</Text>;
        case 'hit':
          return (
            <Pressable
              testID="hit"
              onPress={() => router.push({ pathname: '/chat/[jid]', params: { jid: item.hit.chat, at: item.hit.id, ts: String(item.hit.ts) } })}
              style={({ pressed }) => [styles.hit, pressed && { backgroundColor: t.field }]}>
              <Avatar id={item.hit.chat} name={item.title} size={36} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={styles.hitLine}>
                  <Text style={[type.callout, { color: t.text, fontWeight: '600', flex: 1 }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={[type.caption, { color: t.secondary }]}>{listTime(item.hit.ts)}</Text>
                </View>
                <Text style={[type.callout, { color: t.secondary }]} numberOfLines={2}>
                  {item.hit.from_me ? 'You: ' : ''}
                  {item.hit.kind === 'text' ? item.hit.snippet : describe(item.hit)}
                </Text>
              </View>
            </Pressable>
          );
      }
    },
    [names, open, t],
  );

  return (
    <FlashList
      data={items}
      renderItem={renderItem}
      keyExtractor={(i) =>
        i.kind === 'chat' ? 'c' + i.chat.jid : i.kind === 'hit' ? 'h' + i.hit.chat + i.hit.id : i.kind === 'header' ? 'x' + i.title : 'a'
      }
      getItemType={(i) => i.kind}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      ListHeaderComponent={query ? null : <>{header}</>}
      ListEmptyComponent={
        query ? (
          <Text style={[type.callout, styles.empty, { color: t.secondary }]}>No results</Text>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  archived: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 10 },
  header: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6, letterSpacing: 0.6 },
  hit: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingVertical: 10, alignItems: 'flex-start' },
  hitLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  empty: { textAlign: 'center', marginTop: 40 },
});
