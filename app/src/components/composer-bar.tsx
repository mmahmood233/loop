import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Platform, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/lib/theme';

/**
 * The bar at the bottom of a chat. On Android the bottom safe area can include the open keyboard,
 * which KeyboardAvoidingView has already moved the bar above, so it is skipped while typing.
 */
export function ComposerBar({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return <SafeAreaView edges={typing ? [] : ['bottom']} style={[styles.bar, { borderColor: theme.line }]}>{children}</SafeAreaView>;
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, paddingBottom: 8, gap: 10 },
});
