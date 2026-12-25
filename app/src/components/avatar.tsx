import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { initials } from '@/lib/format';
import { hueOf, useIsDark } from '@/lib/theme';

/** Soft, low-saturation initials; no photos to wait for. */
export const Avatar = memo(function Avatar({ id, name, size = 48 }: { id: string; name: string; size?: number }) {
  const dark = useIsDark();
  const h = hueOf(id);
  const bg = dark ? `hsl(${h}, 18%, 20%)` : `hsl(${h}, 30%, 92%)`;
  const fg = dark ? `hsl(${h}, 35%, 75%)` : `hsl(${h}, 35%, 38%)`;
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: bg }]}>
      <Text style={[styles.text, { color: fg, fontSize: size * 0.36 }]}>{initials(name)}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  text: { fontWeight: '600', letterSpacing: 0.2 },
});
