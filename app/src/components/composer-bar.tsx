import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Platform, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/lib/theme';

/**
 * The bar at the bottom of a chat. KeyboardAvoidingView already lifts it above the open keyboard, so the
 * bottom safe area is skipped while typing. On Android that area can even include the keyboard itself.
 */
export function ComposerBar({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return <SafeAreaView edges={typing ? [] : ['bottom']} style={[styles.bar, { borderColor: theme.line }]}>{children}</SafeAreaView>;
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, paddingBottom: 8, gap: 10 },
});
