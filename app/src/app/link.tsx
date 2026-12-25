import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { post } from '@/lib/api';
import { useSync } from '@/lib/sync';
import { type, useTheme } from '@/lib/theme';

/** Links the server to WhatsApp with a pairing code, all from this phone. */
export default function LinkScreen() {
  const t = useTheme();
  const sync = useSync();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (sync.status?.logged_in) router.back();
  }, [sync.status?.logged_in]);

  async function getCode() {
    setBusy(true);
    setError('');
    try {
      const r = await post<{ code: string }>('/api/link/pair', { phone });
      setCode(r.code);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  const pretty = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: t.bg }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      {!code ? (
        <>
          <Text style={[type.callout, { color: t.secondary }]}>
            Enter the WhatsApp number to link, with its country code. You’ll get a code to type into WhatsApp.
          </Text>
          <TextInput
            value={phone}
            onChangeText={setPhone}
            placeholder="+62 812 3456 7890"
            placeholderTextColor={t.tertiary}
            keyboardType="phone-pad"
            autoFocus
            style={[type.body, styles.input, { backgroundColor: t.field, color: t.text }]}
          />
          {error ? <Text style={[type.callout, { color: t.danger }]}>{error}</Text> : null}
          <Pressable
            disabled={busy || phone.replace(/\D/g, '').length < 8}
            onPress={getCode}
            style={[styles.button, { backgroundColor: t.text, opacity: busy || phone.replace(/\D/g, '').length < 8 ? 0.4 : 1 }]}>
            <Text style={[type.title, { color: t.bg }]}>{busy ? 'Asking WhatsApp…' : 'Get code'}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Pressable onPress={() => void Clipboard.setStringAsync(code)}>
            <Text style={[styles.code, { color: t.text }]} selectable>
              {pretty}
            </Text>
            <Text style={[type.caption, styles.center, { color: t.secondary }]}>Tap to copy</Text>
          </Pressable>
          <Text style={[type.callout, { color: t.text }]}>
            1. Open WhatsApp → Settings → Linked devices{'\n'}
            2. Link a device → Link with phone number instead{'\n'}
            3. Type the code above
          </Text>
          <Text style={[type.caption, { color: t.secondary }]}>
            This screen closes by itself once WhatsApp confirms. Your history then starts coming in; it can take a while.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 20, gap: 16 },
  input: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  button: { borderRadius: 24, paddingVertical: 14, alignItems: 'center' },
  code: { fontSize: 40, fontWeight: '600', letterSpacing: 4, textAlign: 'center', fontVariant: ['tabular-nums'], marginTop: 12 },
  center: { textAlign: 'center' },
});
