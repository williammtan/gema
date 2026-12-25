import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { loadConfig } from '@/lib/config';
import { initDb } from '@/lib/db';
import { startSync } from '@/lib/sync';
import { palette } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const scheme = useColorScheme();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    initDb();
    loadConfig()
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

  return (
    <KeyboardProvider>
      <ThemeProvider value={theme}>
        <Stack screenOptions={{ headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', headerTintColor: p.text }}>
          <Stack.Screen name="index" options={{ title: 'Chats', headerLargeTitleEnabled: true }} />
          <Stack.Screen name="archived" options={{ title: 'Archived' }} />
          <Stack.Screen name="chat/[jid]" options={{ title: '' }} />
          <Stack.Screen name="connect" options={{ title: 'Connect', presentation: 'modal' }} />
          <Stack.Screen name="link" options={{ title: 'Link WhatsApp', presentation: 'modal' }} />
        </Stack>
      </ThemeProvider>
    </KeyboardProvider>
  );
}
