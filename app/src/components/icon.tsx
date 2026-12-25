import { SymbolView, type SymbolViewProps } from 'expo-symbols';

// SF Symbols on iOS; the matching Material Symbols on Android and web.
const material: Record<string, string> = {
  'pin.fill': 'push_pin',
  'bell.slash.fill': 'notifications_off',
  xmark: 'close',
  gearshape: 'settings',
  'arrow.up': 'arrow_upward',
  'play.fill': 'play_arrow',
  waveform: 'graphic_eq',
  'music.note': 'music_note',
  'doc.fill': 'description',
  'mappin.and.ellipse': 'location_on',
  'person.crop.circle': 'account_circle',
  'chart.bar.fill': 'bar_chart',
  calendar: 'calendar_month',
  'eye.slash': 'visibility_off',
};

export function Icon({ name, ...props }: Omit<SymbolViewProps, 'name'> & { name: string }) {
  const m = material[name] ?? 'circle';
  return <SymbolView {...props} name={{ ios: name, android: m, web: m } as SymbolViewProps['name']} />;
}
