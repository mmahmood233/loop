import { useHeaderHeight } from 'expo-router/react-navigation';
import { useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ListingCard } from '@/components/listing-grid';
import { canSave, SaveSearch } from '@/components/save-search';
import { Button, Chip, Loading, Row, T } from '@/components/ui';
import { askAssistant, type ChatTurn } from '@/lib/ai';
import { track } from '@/lib/analytics';
import { searchListings } from '@/lib/api';
import { errorText } from '@/lib/format';
import { GUTTER, RADIUS, useTheme } from '@/lib/theme';
import type { Filters, Listing } from '@/lib/types';

const IDEAS = ['A black jacket under $40', 'A summer dress in good condition', 'What is a used Nike hoodie worth?'];
type Turn = ChatTurn & { items?: Listing[]; filters?: Filters | null };

export default function Assistant() {
  const theme = useTheme();
  const headerHeight = useHeaderHeight();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(question: string) {
    const content = question.trim();
    if (!content || busy) return;
    const next: Turn[] = [...turns, { role: 'user', content }];
    setTurns(next); setText(''); setError(null); setBusy(true);
    try {
      const answer = await askAssistant(next, (f) => searchListings(f));
      track('assistant_answered', { item_count: answer.items.length });
      setTurns([...next, { role: 'assistant', content: answer.message, items: answer.items, filters: answer.filters }]);
    } catch (e) {
      setTurns(turns); setText(content); setError(errorText(e));
    }
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={styles.fill}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" onContentSizeChange={() => scroll.current?.scrollToEnd()}>
        {!turns.length ? (
          <View style={styles.start}>
            <T v="display">What are you looking for?</T>
            <T tone="muted">Describe it your way. I’ll search what’s for sale, or tell you what an item is usually listed for.</T>
            <View style={styles.ideas}>{IDEAS.map((i) => <Chip key={i} title={i} onPress={() => ask(i)} />)}</View>
          </View>
        ) : null}
        {turns.map((t, i) => (
          <View key={i} style={styles.turn}>
            <View style={t.role === 'user' ? [styles.user, { backgroundColor: theme.accent }] : undefined}><T tone={t.role === 'user' ? 'onAccent' : 'text'} selectable>{t.content}</T></View>
            {t.items?.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.items}>{t.items.map((l) => <ListingCard key={l.id} listing={l} width={156} />)}</ScrollView> : null}
            {canSave(t.filters ?? null) ? <SaveSearch filters={t.filters!} from="assistant" /> : null}
          </View>
        ))}
        {busy ? <Loading /> : null}
        {error ? <T tone="danger" accessibilityLiveRegion="polite">{error}</T> : null}
      </ScrollView>
      <SafeAreaView edges={['bottom']} style={[styles.composer, { borderColor: theme.line }]}>
        <Row style={styles.row}>
          <TextInput accessibilityLabel="Ask the assistant" value={text} onChangeText={setText} placeholder="Describe an item" placeholderTextColor={theme.muted} multiline maxLength={2000} style={[styles.input, { color: theme.text, backgroundColor: theme.surface }]} />
          <Button title="Ask" onPress={() => ask(text)} busy={busy} disabled={!text.trim()} />
        </Row>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, padding: GUTTER, gap: 18 },
  start: { flex: 1, justifyContent: 'center', gap: 10 },
  ideas: { alignItems: 'flex-start', gap: 8, marginTop: 10 },
  turn: { gap: 12 },
  user: { alignSelf: 'flex-end', maxWidth: '85%', borderRadius: 18, borderBottomRightRadius: 5, paddingHorizontal: 14, paddingVertical: 10 },
  items: { gap: 12 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, paddingBottom: 8 },
  row: { paddingHorizontal: GUTTER, alignItems: 'flex-end' },
  input: { flex: 1, minHeight: 50, maxHeight: 130, borderRadius: RADIUS, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
});
