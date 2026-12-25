import { router, Stack } from 'expo-router';
import { Icon } from '@/components/icon';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ChatList } from '@/components/chat-list';
import { useConfig } from '@/lib/config';
import { useSync } from '@/lib/sync';
import { type, useTheme } from '@/lib/theme';

// Screen options persist between renders, so the setup screens clear the list's header.
const bareHeader = { title: '', headerSearchBarOptions: undefined, headerRight: undefined };

export default function ChatsScreen() {
  const t = useTheme();
  const config = useConfig();
  const sync = useSync();
  const [query, setQuery] = useState('');

  if (!config) {
    return (
      <View style={[styles.center, { backgroundColor: t.bg }]}>
        <Stack.Screen options={bareHeader} />
        <Text style={[type.largeTitle, { color: t.text }]}>Gema</Text>
        <Text style={[type.callout, styles.lede, { color: t.secondary }]}>
          Your WhatsApp, searchable and fast. Connect to your server to begin.
        </Text>
        <Pressable testID="connect" onPress={() => router.push('/connect')} style={[styles.button, { backgroundColor: t.text }]}>
          <Text style={[type.title, { color: t.bg }]}>Connect</Text>
        </Pressable>
      </View>
    );
  }

  const st = sync.status;
  if (st && !st.logged_in) {
    return (
      <View style={[styles.center, { backgroundColor: t.bg }]}>
        <Stack.Screen options={bareHeader} />
        <Text style={[type.title, { color: t.text }]}>Link your WhatsApp</Text>
        <Text style={[type.callout, styles.lede, { color: t.secondary }]}>
          The server is running but not linked to a WhatsApp account yet.
        </Text>
        <Pressable testID="link" onPress={() => router.push('/link')} style={[styles.button, { backgroundColor: t.text }]}>
          <Text style={[type.title, { color: t.bg }]}>Link WhatsApp</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/connect')} hitSlop={10}>
          <Text style={[type.callout, { color: t.secondary }]}>Server settings</Text>
        </Pressable>
      </View>
    );
  }

  let line = '';
  if (sync.error && !sync.online) line = 'Can’t reach the server';
  else if (sync.error) line = `Couldn’t sync: ${sync.error.slice(0, 80)}`;
  else if (!sync.online) line = 'Connecting…';
  else if (st && !st.connected) line = 'WhatsApp is reconnecting…';
  else if (st && st.history_progress > 0 && st.history_progress < 100) line = `Bringing in your history · ${st.history_progress}%`;

  return (
    <>
      <Stack.Screen
        options={{
          // Set again here: the welcome screen turns these off, and options persist.
          title: 'Chats',
          headerLargeTitleEnabled: true,
          headerSearchBarOptions: {
            placeholder: 'Search',
            onChangeText: (e) => setQuery(e.nativeEvent.text),
            onCancelButtonPress: () => setQuery(''),
          },
          headerRight: () => (
            <Pressable testID="settings" accessibilityLabel="Settings" onPress={() => router.push('/connect')} hitSlop={10}>
              <Icon name="gearshape" size={20} tintColor={t.text} />
            </Pressable>
          ),
        }}
      />
      <ChatList
        query={query}
        header={line ? <Text style={[type.caption, styles.status, { color: t.secondary }]}>{line}</Text> : null}
      />
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  lede: { textAlign: 'center', maxWidth: 300 },
  button: { marginTop: 16, borderRadius: 24, paddingHorizontal: 28, paddingVertical: 13 },
  status: { paddingHorizontal: 20, paddingBottom: 6 },
});
