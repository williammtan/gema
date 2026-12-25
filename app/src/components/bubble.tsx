import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { mediaSource } from '@/lib/api';
import { describe, duration, fileSize } from '@/lib/format';
import { hueOf, type, useIsDark, useTheme } from '@/lib/theme';
import type { Message } from '@/lib/types';

export type BubbleProps = {
  m: Message;
  first: boolean; // first of a run from one sender
  last: boolean; // last of a run
  senderName?: string; // shown on the first bubble of a run in groups
  quoted?: Message;
  quotedName?: string;
  reactions?: string[];
  onRetry?: (m: Message) => void;
};

const R = 20;
const r = 6;

export const Bubble = memo(function Bubble({ m, first, last, senderName, quoted, quotedName, reactions, onRetry }: BubbleProps) {
  const t = useTheme();
  const dark = useIsDark();
  const out = m.from_me;
  const bg = out ? t.bubbleOut : t.bubbleIn;
  const fg = out ? t.bubbleOutText : t.bubbleInText;
  const corners = out
    ? { borderTopRightRadius: first ? R : r, borderBottomRightRadius: last ? R : r }
    : { borderTopLeftRadius: first ? R : r, borderBottomLeftRadius: last ? R : r };
  const visual = !m.deleted && (m.kind === 'image' || m.kind === 'video' || m.kind === 'sticker');
  const caption = m.text?.trim();

  return (
    <View style={[styles.wrap, { alignItems: out ? 'flex-end' : 'flex-start', marginTop: first ? 8 : 2 }]}>
      {senderName && first && !out ? (
        <Text style={[styles.sender, { color: `hsl(${hueOf(m.sender)}, 40%, ${dark ? 70 : 42}%)` }]} numberOfLines={1}>
          {senderName}
        </Text>
      ) : null}
      <Pressable
        disabled={!(out && m.status < 0)}
        onPress={() => onRetry?.(m)}
        style={[
          styles.bubble,
          corners,
          { backgroundColor: m.kind === 'sticker' ? 'transparent' : bg },
          visual && styles.visual,
          m.status === 0 && out && { opacity: 0.6 },
        ]}>
        {quoted ? (
          <View style={[styles.quote, { borderLeftColor: out ? t.bubbleOutText : t.accent }]}>
            <Text style={[type.caption, styles.quoteName, { color: fg }]} numberOfLines={1}>
              {quotedName}
            </Text>
            <Text style={[type.caption, { color: fg, opacity: 0.75 }]} numberOfLines={2}>
              {describe(quoted)}
            </Text>
          </View>
        ) : null}
        {visual ? <Visual m={m} /> : null}
        {m.deleted ? (
          <Text style={[type.body, styles.text, { color: fg, opacity: 0.55, fontStyle: 'italic' }]}>Message deleted</Text>
        ) : m.kind === 'text' ? (
          <Text style={[type.body, styles.text, { color: fg }]} selectable>
            {m.text}
          </Text>
        ) : visual ? (
          caption ? (
            <Text style={[type.body, styles.text, styles.caption, { color: fg }]} selectable>
              {caption}
            </Text>
          ) : null
        ) : (
          <Attachment m={m} color={fg} />
        )}
      </Pressable>
      {reactions?.length ? (
        <View style={[styles.reactions, { backgroundColor: t.bg, borderColor: t.hairline }]}>
          <Text style={styles.reactionText}>
            {[...new Set(reactions)].join('')}
            {reactions.length > 1 ? ` ${reactions.length}` : ''}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

function Visual({ m }: { m: Message }) {
  const md = m.media ?? {};
  const w = md.w || 3;
  const h = md.h || 4;
  const width = m.kind === 'sticker' ? 140 : 240;
  const height = Math.min(320, Math.max(120, (width * h) / w));
  const thumb = md.thumb ? { uri: `data:image/jpeg;base64,${md.thumb}` } : undefined;
  const full = m.kind === 'video' ? undefined : mediaSource(m.chat, m.id);
  return (
    <View>
      <Image
        source={full ?? thumb}
        placeholder={thumb}
        placeholderContentFit="cover"
        contentFit={m.kind === 'sticker' ? 'contain' : 'cover'}
        transition={150}
        style={{ width, height: m.kind === 'sticker' ? width : height }}
        recyclingKey={m.id}
      />
      {m.kind === 'video' ? (
        <View style={styles.play}>
          <SymbolView name="play.fill" size={18} tintColor="#fff" />
          {md.seconds ? <Text style={styles.playText}>{duration(md.seconds)}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

function Attachment({ m, color }: { m: Message; color: string }) {
  const md = m.media ?? {};
  let icon = 'doc.fill';
  let title = describe(m);
  let sub = '';
  switch (m.kind) {
    case 'audio':
      icon = md.ptt ? 'waveform' : 'music.note';
      title = md.ptt ? 'Voice message' : 'Audio';
      sub = duration(md.seconds);
      break;
    case 'document':
      title = md.file_name ?? 'Document';
      sub = [md.pages ? `${md.pages} pages` : '', md.size ? fileSize(md.size) : ''].filter(Boolean).join(' · ');
      break;
    case 'location':
      icon = 'mappin.and.ellipse';
      title = m.text || 'Location';
      break;
    case 'contact':
      icon = 'person.crop.circle';
      title = m.text || 'Contact';
      break;
    case 'poll':
      icon = 'chart.bar.fill';
      title = m.text ?? 'Poll';
      break;
    case 'event':
      icon = 'calendar';
      title = m.text ?? 'Event';
      break;
    case 'view_once':
      icon = 'eye.slash';
      title = 'View once · open on your phone';
      break;
  }
  return (
    <View style={styles.attachment}>
      <SymbolView name={icon as any} size={20} tintColor={color} />
      <View style={{ flexShrink: 1 }}>
        <Text style={[type.callout, { color, fontWeight: '500' }]}>{title}</Text>
        {sub ? <Text style={[type.caption, { color, opacity: 0.6 }]}>{sub}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 12 },
  sender: { fontSize: 12, fontWeight: '600', marginLeft: 12, marginBottom: 2 },
  bubble: { maxWidth: '80%', borderRadius: R, overflow: 'hidden' },
  visual: { padding: 0 },
  text: { paddingHorizontal: 14, paddingVertical: 8 },
  caption: { paddingTop: 6 },
  quote: { marginHorizontal: 10, marginTop: 8, paddingLeft: 8, borderLeftWidth: 2, opacity: 0.9 },
  quoteName: { fontWeight: '600' },
  attachment: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  play: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  playText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  reactions: {
    marginTop: -6,
    marginHorizontal: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  reactionText: { fontSize: 13 },
});
