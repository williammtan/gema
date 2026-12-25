import * as Haptics from 'expo-haptics';
import { Icon } from '@/components/icon';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardStickyView } from '@/lib/keyboard';

import { type, useTheme } from '@/lib/theme';

export function Composer({ onSend }: { onSend: (text: string) => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const canSend = text.trim().length > 0;

  const send = () => {
    if (!canSend) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSend(text.trim());
    setText('');
  };

  return (
    <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom - 6 }}>
      <View style={[styles.bar, { paddingBottom: insets.bottom + 6, backgroundColor: t.bg }]}>
        <View style={[styles.field, { backgroundColor: t.field }]}>
          <TextInput
            testID="composer"
            value={text}
            onChangeText={setText}
            placeholder="Message"
            placeholderTextColor={t.secondary}
            multiline
            style={[type.body, styles.input, { color: t.text }]}
          />
          {canSend ? (
            <Pressable testID="send" accessibilityLabel="Send" onPress={send} hitSlop={8} style={[styles.send, { backgroundColor: t.accent }]}>
              <Icon name="arrow.up" size={16} weight="bold" tintColor={t.onAccent} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </KeyboardStickyView>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 10, paddingTop: 6 },
  field: { flexDirection: 'row', alignItems: 'flex-end', borderRadius: 22, paddingLeft: 16, paddingRight: 5, minHeight: 40 },
  input: { flex: 1, maxHeight: 140, paddingTop: 9, paddingBottom: 9 },
  send: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginBottom: 5 },
});
