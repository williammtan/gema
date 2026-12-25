import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, type ScrollViewProps, StyleSheet, Text, View } from 'react-native';
import { KeyboardChatScrollView } from '@/lib/keyboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bubble } from '@/components/bubble';
import { Composer } from '@/components/composer';
import {
  chatMessages,
  chatReactions,
  contactNames,
  countMessages,
  db,
  getChat,
  messagesByIds,
  phoneOf,
  useDbVersion,
} from '@/lib/db';
import { clockTime, dayKey, daySeparator } from '@/lib/format';
import { loadBackTo, loadOlder, markRead, retrySend, sendText } from '@/lib/sync';
import { type, useTheme } from '@/lib/theme';
import type { Chat, Message } from '@/lib/types';

type Row =
  | { kind: 'sep'; key: string; label: string }
  | { kind: 'msg'; key: string; m: Message; first: boolean; last: boolean }
  | { kind: 'receipt'; key: string; m: Message };

const PAGE = 80;
const RUN_GAP = 3 * 60_000; // messages closer than this from one sender form a run
const TIME_GAP = 60 * 60_000; // a gap this long gets its own time label

function buildRows(msgs: Message[]): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const prev = msgs[i - 1];
    const next = msgs[i + 1];
    const breakBefore = !prev || dayKey(prev.ts) !== dayKey(m.ts) || m.ts - prev.ts > TIME_GAP;
    if (breakBefore) rows.push({ kind: 'sep', key: 's' + m.id, label: `${daySeparator(m.ts)}  ${clockTime(m.ts)}` });
    const sameRun = (a: Message, b: Message) =>
      a.sender === b.sender && a.from_me === b.from_me && Math.abs(b.ts - a.ts) <= RUN_GAP && dayKey(a.ts) === dayKey(b.ts);
    const first = breakBefore || !sameRun(prev, m);
    const last = !next || !sameRun(m, next) || next.ts - m.ts > TIME_GAP;
    rows.push({ kind: 'msg', key: 'm' + m.id, m, first, last });
  }
  const tail = msgs[msgs.length - 1];
  if (tail?.from_me) rows.push({ kind: 'receipt', key: 'r' + tail.id, m: tail });
  return rows;
}

function receiptLabel(m: Message) {
  switch (m.status) {
    case -1:
      return 'Not sent · Tap to retry';
    case 0:
      return 'Sending…';
    case 1:
      return 'Sent';
    case 2:
      return 'Delivered';
    default:
      return 'Read';
  }
}

export default function ChatScreen() {
  const { jid, at, ts } = useLocalSearchParams<{ jid: string; at?: string; ts?: string }>();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const v = useDbVersion();
  const list = useRef<FlashListRef<Row>>(null);

  const [limit, setLimit] = useState(PAGE);
  const [chat, setChat] = useState<(Chat & { title: string }) | null>(null);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [reactions, setReactions] = useState<Map<string, string[]>>(new Map());
  const [quoted, setQuoted] = useState<Map<string, Message>>(new Map());

  useEffect(() => {
    let live = true;
    void (async () => {
      const [c, ms, n, r] = await Promise.all([getChat(jid), chatMessages(jid, limit), contactNames(), chatReactions(jid)]);
      const have = new Set(ms.map((m) => m.id));
      const missing = [...new Set(ms.map((m) => m.quoted_id).filter((id): id is string => !!id && !have.has(id)))];
      const q = await messagesByIds(jid, missing);
      for (const m of ms) q.set(m.id, m);
      if (!live) return;
      setChat(c);
      setMsgs(ms);
      setNames(n);
      setReactions(r);
      setQuoted(q);
    })();
    return () => {
      live = false;
    };
  }, [jid, limit, v]);

  // Opening a chat reads it, on the phone and in WhatsApp.
  useEffect(() => {
    if (chat && chat.unread > 0) void markRead(jid);
  }, [chat, jid]);

  // Arriving from a search result: widen the window to include the message, then centre it.
  const jumped = useRef(false);
  useEffect(() => {
    if (!at || jumped.current) return;
    void (async () => {
      const find = () => db.getFirstAsync<{ ts: number }>(`SELECT ts FROM messages WHERE chat = ? AND id = ?`, jid, at);
      let target = await find();
      if (!target && ts) {
        await loadBackTo(jid, Number(ts)).catch(() => {});
        target = await find();
      }
      if (!target) return;
      const newer = await db.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM messages WHERE chat = ? AND ts >= ?`, jid, target.ts);
      setLimit((l) => Math.max(l, (newer?.n ?? 0) + 20));
    })();
  }, [at, jid, ts]);

  const rows = useMemo(() => buildRows(msgs), [msgs]);

  useEffect(() => {
    if (!at || jumped.current) return;
    const index = rows.findIndex((r) => r.kind === 'msg' && r.m.id === at);
    if (index < 0) return;
    jumped.current = true;
    setTimeout(() => void list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 }), 50);
  }, [rows, at]);

  // The header's height settles while the chat is opening, which moves the content; stay at the newest message.
  useEffect(() => {
    if (!at) requestAnimationFrame(() => void list.current?.scrollToEnd({ animated: false }));
  }, [at, headerHeight]);

  const loading = useRef(false);
  const exhausted = useRef(false);
  const onStartReached = useCallback(async () => {
    if (loading.current || exhausted.current) return;
    loading.current = true;
    try {
      const have = await countMessages(jid);
      if (have <= limit) {
        const got = await loadOlder(jid, PAGE).catch(() => 0);
        if (got === 0) exhausted.current = true;
      }
      setLimit((l) => l + PAGE);
    } finally {
      loading.current = false;
    }
  }, [jid, limit]);

  const nameOf = useCallback((jidOrSender: string) => names.get(jidOrSender) ?? phoneOf(jidOrSender), [names]);

  const renderItem = useCallback(
    ({ item }: { item: Row }) => {
      if (item.kind === 'sep') {
        return <Text style={[type.micro, styles.sep, { color: t.secondary }]}>{item.label}</Text>;
      }
      if (item.kind === 'receipt') {
        const failed = item.m.status < 0;
        return (
          <Pressable disabled={!failed} onPress={() => void retrySend(item.m)}>
            <Text style={[type.micro, styles.receipt, { color: failed ? t.danger : t.secondary }]}>{receiptLabel(item.m)}</Text>
          </Pressable>
        );
      }
      const m = item.m;
      const q = m.quoted_id ? quoted.get(m.quoted_id) : undefined;
      return (
        <Bubble
          m={m}
          first={item.first}
          last={item.last}
          senderName={chat?.is_group ? nameOf(m.sender) : undefined}
          quoted={q}
          quotedName={q ? (q.from_me ? 'You' : nameOf(q.sender)) : undefined}
          reactions={reactions.get(m.id)}
          onRetry={(x) => void retrySend(x)}
        />
      );
    },
    [chat?.is_group, nameOf, quoted, reactions, t],
  );

  // The list lifts with the keyboard; the composer rides on top of it.
  const offset = Math.max(0, insets.bottom - 6);
  const ScrollComponent = useMemo(
    () =>
      function ChatScroll(props: ScrollViewProps) {
        return <KeyboardChatScrollView {...props} offset={offset} />;
      },
    [offset],
  );

  return (
    <View style={[styles.screen, { backgroundColor: t.bg }]}>
      <Stack.Screen options={{ title: chat?.title ?? '' }} />
      <FlashList
        ref={list}
        data={rows}
        renderItem={renderItem}
        keyExtractor={(r) => r.key}
        getItemType={(r) => (r.kind === 'msg' ? r.m.kind : r.kind)}
        maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2 }}
        onStartReached={onStartReached}
        onStartReachedThreshold={0.6}
        renderScrollComponent={ScrollComponent}
        keyboardDismissMode="interactive"
        // The header floats over the list, so the oldest message needs room to clear it.
        contentContainerStyle={{ paddingTop: headerHeight + 8, paddingBottom: 8 }}
      />
      <Composer onSend={(text) => void sendText(jid, text)} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  sep: { textAlign: 'center', marginTop: 18, marginBottom: 6, fontWeight: '500' },
  receipt: { textAlign: 'right', paddingHorizontal: 18, marginTop: 3 },
});
