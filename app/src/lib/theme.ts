import { useColorScheme } from 'react-native';

// Black and white, one accent. Text and space do the work.
export const palette = {
  light: {
    bg: '#FFFFFF',
    text: '#0B0B0C',
    secondary: '#86868B',
    tertiary: '#C7C7CC',
    hairline: 'rgba(0,0,0,0.07)',
    field: '#F2F2F4',
    bubbleIn: '#F1F1F3',
    bubbleInText: '#0B0B0C',
    bubbleOut: '#0B0B0C',
    bubbleOutText: '#FFFFFF',
    accent: '#3D5AFE',
    onAccent: '#FFFFFF',
    danger: '#E5484D',
  },
  dark: {
    bg: '#000000',
    text: '#F5F5F7',
    secondary: '#8E8E93',
    tertiary: '#48484A',
    hairline: 'rgba(255,255,255,0.09)',
    field: '#1C1C1E',
    bubbleIn: '#1C1C1E',
    bubbleInText: '#F5F5F7',
    bubbleOut: '#F5F5F7',
    bubbleOutText: '#0B0B0C',
    accent: '#8C9BFF',
    onAccent: '#0B0B0C',
    danger: '#FF6369',
  },
};

export type Theme = typeof palette.light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? palette.dark : palette.light;
}

export function useIsDark() {
  return useColorScheme() === 'dark';
}

/** A stable hue for a person or chat, used for avatars and group sender names. */
export function hueOf(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

export const type = {
  largeTitle: { fontSize: 34, fontWeight: '700' as const, letterSpacing: 0.3 },
  title: { fontSize: 17, fontWeight: '600' as const, letterSpacing: -0.4 },
  body: { fontSize: 17, letterSpacing: -0.4, lineHeight: 22 },
  callout: { fontSize: 15, letterSpacing: -0.2, lineHeight: 20 },
  caption: { fontSize: 13, letterSpacing: -0.1 },
  micro: { fontSize: 11, letterSpacing: 0.1 },
};
