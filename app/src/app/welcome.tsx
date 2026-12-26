import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Brands, Sizes, Styles } from '@/components/taste';
import { Button, T } from '@/components/ui';
import { track } from '@/lib/analytics';
import { saveTaste } from '@/lib/api';
import { errorText } from '@/lib/format';
import { useSession, useUserId } from '@/lib/session';
import { GUTTER, useTheme } from '@/lib/theme';
import type { Taste } from '@/lib/types';

const STEPS = [
  { title: 'What do you like to wear?', body: 'Your first feed starts from this. You can change it later in Profile.', Choices: Styles, count: (t: Taste) => t.categories.length },
  { title: 'What sizes fit you?', body: 'Items in your size come up first.', Choices: Sizes, count: (t: Taste) => t.sizes.length },
  { title: 'Any favourite brands?', body: 'Pick a few, or add your own.', Choices: Brands, count: (t: Taste) => t.brands.length },
];

export default function Welcome() {
  const theme = useTheme();
  const userId = useUserId();
  const { finishWelcome } = useSession();
  const [step, setStep] = useState(0);
  const [taste, setTaste] = useState<Taste>({ categories: [], sizes: [], brands: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, body, Choices, count } = STEPS[step];
  const last = step === STEPS.length - 1;

  async function next() {
    if (!last) return setStep(step + 1);
    setBusy(true);
    setError(null);
    try {
      await saveTaste(userId, taste);
      track('welcome_finished', { categories: taste.categories.length, sizes: taste.sizes.length, brands: taste.brands.length });
      finishWelcome();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.fill}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <View accessible accessibilityLabel={`Step ${step + 1} of ${STEPS.length}`} style={styles.bars}>
          {STEPS.map((s, i) => <View key={s.title} style={[styles.bar, { backgroundColor: i <= step ? theme.accent : theme.line }]} />)}
        </View>
        <ScrollView key={step} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <T v="display">{title}</T>
          <T tone="muted" style={styles.body}>{body}</T>
          <Choices taste={taste} onChange={(patch) => setTaste((t) => ({ ...t, ...patch }))} />
        </ScrollView>
        <View style={styles.footer}>
          {error ? <T tone="danger" accessibilityLiveRegion="polite">{error}</T> : null}
          <Button title={last ? 'See my feed' : count(taste) ? 'Next' : 'Skip'} kind={last || count(taste) ? 'primary' : 'secondary'} onPress={next} busy={busy} />
          {step ? <Button title="Back" kind="secondary" onPress={() => setStep(step - 1)} disabled={busy} /> : null}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bars: { flexDirection: 'row', gap: 6, paddingHorizontal: GUTTER, paddingTop: 12 },
  bar: { flex: 1, height: 4, borderRadius: 2 },
  content: { padding: GUTTER, paddingTop: 28, gap: 10 },
  body: { marginBottom: 14 },
  footer: { padding: GUTTER, gap: 10 },
});
