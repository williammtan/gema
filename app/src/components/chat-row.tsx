import { Icon } from '@/components/icon';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from './avatar';
import type { ChatListItem } from '@/lib/db';
import { describe, listTime } from '@/lib/format';
import { type, useTheme } from '@/lib/theme';

export const ChatRow = memo(function ChatRow({
  chat,
  senderName,
  onPress,
}: {
  chat: ChatListItem;
  senderName?: string;
  onPress: (jid: string) => void;
}) {
  const t = useTheme();
  const p = chat.preview;
  let preview = p ? describe(p) : '';
  if (p && chat.is_group && !p.deleted) preview = `${p.from_me ? 'You' : (senderName ?? '…')}: ${preview}`;
  const muted = chat.muted_until !== 0 && (chat.muted_until < 0 || chat.muted_until * 1000 > Date.now());
  const unread = chat.unread > 0;

  return (
    <Pressable
      testID="chat-row"
      onPress={() => onPress(chat.jid)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.field }]}>
      <Avatar id={chat.jid} name={chat.title} />
      <View style={styles.body}>
        <View style={styles.line}>
          <Text style={[type.title, styles.name, { color: t.text }]} numberOfLines={1}>
            {chat.title}
          </Text>
          {chat.pinned && <Icon name="pin.fill" size={11} tintColor={t.tertiary} style={styles.pin} />}
          <Text style={[type.caption, { color: unread && !muted ? t.accent : t.secondary }]}>{listTime(chat.last_ts)}</Text>
        </View>
        <View style={styles.line}>
          <Text style={[type.callout, styles.preview, { color: t.secondary }]} numberOfLines={2}>
            {p?.from_me && p.status < 0 ? '⚠︎ ' : ''}
            {preview}
          </Text>
          {unread ? (
            <View style={[styles.badge, { backgroundColor: muted ? t.secondary : t.accent }]}>
              <Text style={[styles.badgeText, { color: muted ? t.bg : t.onAccent }]}>
                {chat.unread > 99 ? '99+' : chat.unread}
              </Text>
            </View>
          ) : muted ? (
            <Icon name="bell.slash.fill" size={12} tintColor={t.tertiary} />
          ) : null}
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 11, gap: 14 },
  body: { flex: 1, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flex: 1 },
  pin: { width: 11, height: 11 },
  preview: { flex: 1 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
