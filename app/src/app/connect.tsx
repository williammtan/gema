import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { type Config, parseConnectCode, saveConfig, useConfig } from '@/lib/config';
import { startSync, stopSync, useSync } from '@/lib/sync';
import { type, useTheme } from '@/lib/theme';

/** Connect this phone to a server, or show and change the current connection. */
export default function ConnectScreen() {
  const t = useTheme();
  const config = useConfig();
  const sync = useSync();
  const [perm, requestPerm] = useCameraPermissions();
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scanned = useRef(false);

  async function connect(c: Config) {
    setBusy(true);
    setError('');
    try {
      const base = c.url.trim().replace(/\/+$/, '');
      const res = await fetch(base + '/api/status', { headers: { Authorization: `Bearer ${c.token.trim()}` } });
      if (res.status === 401) throw new Error('The server did not accept this token.');
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      await saveConfig(c);
      await startSync();
      router.back();
    } catch (e) {
      scanned.current = false;
      setError(e instanceof Error && e.message !== 'Network request failed' ? e.message : 'Can’t reach that address.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    await stopSync();
    await saveConfig(null);
    router.back();
  }

  if (config) {
    const st = sync.status;
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: t.bg }} contentContainerStyle={styles.body}>
        <Stack.Screen options={{ title: 'Server' }} />
        <Field label="Address" value={config.url} />
        <Field label="Live connection" value={sync.online ? 'Connected' : 'Offline'} />
        <Field label="WhatsApp" value={st ? (st.logged_in ? (st.connected ? 'Linked · online' : 'Linked · reconnecting') : 'Not linked') : '—'} />
        {st?.me ? <Field label="Account" value={'+' + st.me.split('@')[0].split(':')[0]} /> : null}
        <Pressable testID="disconnect" onPress={disconnect} style={[styles.button, { backgroundColor: t.field }]}>
          <Text style={[type.title, { color: t.danger }]}>Disconnect this phone</Text>
        </Pressable>
        <Text style={[type.caption, { color: t.secondary }]}>
          Disconnecting clears the chats stored on this phone. Your WhatsApp stays linked to the server.
        </Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: t.bg }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <Text style={[type.callout, { color: t.secondary }]}>
        Scan the connection code your server prints when it starts.
      </Text>
      <View style={[styles.camera, { backgroundColor: t.field }]}>
        {perm?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (scanned.current || busy) return;
              const c = parseConnectCode(data);
              if (!c) return;
              scanned.current = true;
              void connect(c);
            }}
          />
        ) : (
          <Pressable onPress={requestPerm} style={styles.cameraPrompt}>
            <Text style={[type.title, { color: t.text }]}>Allow camera</Text>
          </Pressable>
        )}
      </View>

      <Text style={[type.caption, styles.or, { color: t.secondary }]}>OR ENTER IT BY HAND</Text>
      <TextInput
        testID="server-url"
        value={url}
        onChangeText={setUrl}
        placeholder="http://100.x.y.z:7777"
        placeholderTextColor={t.tertiary}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={[type.body, styles.input, { backgroundColor: t.field, color: t.text }]}
      />
      <TextInput
        testID="server-token"
        value={token}
        onChangeText={setToken}
        placeholder="Token"
        placeholderTextColor={t.tertiary}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        style={[type.body, styles.input, { backgroundColor: t.field, color: t.text }]}
      />
      {error ? <Text style={[type.callout, { color: t.danger }]}>{error}</Text> : null}
      <Pressable
        testID="connect-submit"
        disabled={busy || !url || !token}
        onPress={() => void connect({ url, token })}
        style={[styles.button, { backgroundColor: t.text, opacity: busy || !url || !token ? 0.4 : 1 }]}>
        <Text style={[type.title, { color: t.bg }]}>{busy ? 'Connecting…' : 'Connect'}</Text>
      </Pressable>
    </ScrollView>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[type.caption, { color: t.secondary }]}>{label}</Text>
      <Text style={[type.body, { color: t.text }]} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: 20, gap: 14 },
  camera: { height: 280, borderRadius: 20, overflow: 'hidden' },
  cameraPrompt: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  or: { textAlign: 'center', marginTop: 8, letterSpacing: 0.6 },
  input: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  button: { borderRadius: 24, paddingVertical: 14, alignItems: 'center', marginTop: 6 },
  field: { gap: 2, paddingVertical: 4 },
});
