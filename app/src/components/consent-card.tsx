import { StyleSheet, View } from 'react-native';

import { setConsent, useConsent } from '@/lib/analytics';
import { GUTTER, RADIUS, useTheme } from '@/lib/theme';
import { Button, Row, T } from './ui';

/** Asks once. The choice can be changed in Profile. */
export function ConsentCard() {
  const theme = useTheme();
  if (useConsent() !== 'unset') return null;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <T v="heading">Help improve Loop?</T>
      <T v="small" tone="muted">Share anonymous usage data, such as which screens you open. Never your messages, searches or personal details.</T>
      <Row>
        <Button title="No thanks" kind="secondary" onPress={() => void setConsent(false)} style={[styles.button, { backgroundColor: theme.bg }]} />
        <Button title="Share" kind="secondary" onPress={() => void setConsent(true)} style={[styles.button, { backgroundColor: theme.bg }]} />
      </Row>
    </View>
  );
}

const styles = StyleSheet.create({ card: { marginHorizontal: GUTTER, borderRadius: RADIUS, padding: 16, gap: 8 }, button: { flex: 1 } });
