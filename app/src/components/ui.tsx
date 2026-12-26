import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type PressableProps, type StyleProp, type TextInputProps, type TextProps, type ViewStyle } from 'react-native';

import { RADIUS, useTheme } from '@/lib/theme';

const sizes = {
  display: { fontSize: 34, lineHeight: 39, fontWeight: '800', letterSpacing: -1 },
  title: { fontSize: 24, lineHeight: 29, fontWeight: '800', letterSpacing: -0.5 },
  heading: { fontSize: 17, lineHeight: 23, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
} as const;

export function T({ v = 'body', tone = 'text', style, ...props }: TextProps & { v?: keyof typeof sizes; tone?: 'text' | 'muted' | 'accent' | 'danger' | 'onAccent' }) {
  const theme = useTheme();
  const heading = v === 'display' || v === 'title' || v === 'heading';
  return <Text accessibilityRole={heading ? 'header' : undefined} {...props} style={[sizes[v], { color: theme[tone] }, style]} />;
}

type ButtonProps = Omit<PressableProps, 'style' | 'children'> & { title: string; kind?: 'primary' | 'secondary' | 'danger'; busy?: boolean; style?: StyleProp<ViewStyle> };
export function Button({ title, kind = 'primary', busy, disabled, style, ...props }: ButtonProps) {
  const theme = useTheme();
  const primary = kind === 'primary';
  const tone = primary ? 'onAccent' : kind === 'danger' ? 'danger' : 'text';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      disabled={disabled || busy}
      {...props}
      style={({ pressed }) => [styles.button, { backgroundColor: primary ? theme.accent : theme.surface, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }, style]}>
      {busy ? <ActivityIndicator color={theme[tone]} /> : <T v="heading" accessibilityRole="none" tone={tone}>{title}</T>}
    </Pressable>
  );
}

export function Field({ label, error, hint, style, ...props }: TextInputProps & { label: string; error?: string | null; hint?: string | null }) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <T v="small" style={styles.label}>{label}</T>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.muted}
        {...props}
        style={[styles.input, { color: theme.text, backgroundColor: theme.surface, borderColor: error ? theme.danger : 'transparent' }, props.multiline && styles.multiline, style]}
      />
      {error ? <T v="small" tone="danger" accessibilityLiveRegion="polite">{error}</T> : hint ? <T v="small" tone="muted">{hint}</T> : null}
    </View>
  );
}

export function Chip({ title, selected, onPress }: { title: string; selected?: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress} hitSlop={4}
      style={({ pressed }) => [styles.chip, { backgroundColor: selected ? theme.text : theme.surface, opacity: pressed ? 0.7 : 1 }]}>
      <Text style={[sizes.small, styles.label, { color: selected ? theme.bg : theme.text }]}>{title}</Text>
    </Pressable>
  );
}

export function Loading() {
  const theme = useTheme();
  return <View style={styles.center}><ActivityIndicator accessibilityLabel="Loading" color={theme.muted} /></View>;
}

/** Empty and error states share one layout: what happened, then what to do next. */
export function Notice({ title, body, action, onAction }: { title: string; body?: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.center}>
      <T v="heading" style={styles.centerText}>{title}</T>
      {body ? <T tone="muted" style={styles.centerText}>{body}</T> : null}
      {action ? <Button title={action} kind="secondary" onPress={onAction} style={styles.noticeButton} /> : null}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  button: { minHeight: 50, borderRadius: RADIUS, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  field: { gap: 6 },
  label: { fontWeight: '600' },
  input: { minHeight: 50, borderRadius: RADIUS, borderWidth: 1.5, paddingHorizontal: 14, fontSize: 16 },
  multiline: { minHeight: 112, paddingTop: 13, paddingBottom: 13, textAlignVertical: 'top' },
  chip: { minHeight: 38, borderRadius: 19, paddingHorizontal: 14, justifyContent: 'center' },
  center: { flexGrow: 1, minHeight: 240, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
  centerText: { textAlign: 'center' },
  noticeButton: { marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
