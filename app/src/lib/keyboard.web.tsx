// The browser has no software keyboard to track: plain stand-ins for the web demo.
import type { ReactNode } from 'react';
import { ScrollView, type ScrollViewProps, View, type ViewProps } from 'react-native';

export function KeyboardProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function KeyboardStickyView({ offset: _offset, ...props }: ViewProps & { offset?: { closed?: number; opened?: number } }) {
  return <View {...props} />;
}

export function KeyboardChatScrollView({ offset: _offset, ...props }: ScrollViewProps & { offset?: number }) {
  return <ScrollView {...props} />;
}
