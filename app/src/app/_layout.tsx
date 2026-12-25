import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { Pressable, useColorScheme } from 'react-native';

import { Icon } from '@/components/icon';
import { KeyboardProvider } from '@/lib/keyboard';

import { loadConfig } from '@/lib/config';
import { initDb } from '@/lib/db';
import { startSync } from '@/lib/sync';
import { palette } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const scheme = useColorScheme();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    initDb()
      .then(loadConfig)
      .then((c) => {
        if (c) void startSync();
      })
      .finally(() => {
        setReady(true);
        void SplashScreen.hideAsync();
      });
  }, []);

  if (!ready) return null;

  const p = scheme === 'dark' ? palette.dark : palette.light;
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: p.bg, card: p.bg, text: p.text, primary: p.accent, border: p.hairline },
  };

  const modal = {
    presentation: 'modal' as const,
    headerLeft: () => (
      <Pressable testID="close" accessibilityLabel="Close" onPress={() => router.back()} hitSlop={10}>
        <Icon name="xmark" size={18} tintColor={p.text} />
      </Pressable>
    ),
  };

  return (
    <KeyboardProvider>
      <ThemeProvider value={theme}>
        <Stack screenOptions={{ headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', headerTintColor: p.text }}>
          <Stack.Screen name="index" options={{ title: 'Chats', headerLargeTitleEnabled: true }} />
          <Stack.Screen name="archived" options={{ title: 'Archived' }} />
          <Stack.Screen name="chat/[jid]" options={{ title: '' }} />
          <Stack.Screen name="connect" options={{ title: 'Connect', ...modal }} />
          <Stack.Screen name="link" options={{ title: 'Link WhatsApp', ...modal }} />
        </Stack>
      </ThemeProvider>
    </KeyboardProvider>
  );
}
