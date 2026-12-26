import { useHeaderHeight } from 'expo-router/react-navigation';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Chip, Loading, Notice, Row, T } from '@/components/ui';
import { suggestReplies } from '@/lib/ai';
import { track } from '@/lib/analytics';
import { getConversation, getMessages, getOffers, makeOffer, markRead, messageWarnings, respondToOffer, sendMessage } from '@/lib/api';
import { errorText, label, money, parseMoney } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { GUTTER, RADIUS, useTheme } from '@/lib/theme';
import type { Message } from '@/lib/types';
import { useLoad } from '@/lib/use-load';

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useUserId();
  const theme = useTheme();
  const headerHeight = useHeaderHeight();
  const [text, setText] = useState('');
  const [offering, setOffering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const { data, error, reload } = useLoad(async () => {
    const [conversation, messages, offers] = await Promise.all([getConversation(id), getMessages(id), getOffers(id)]);
    const [warnings] = await Promise.all([messageWarnings(messages.filter((m) => m.sender_id !== userId).slice(0, 50).map((m) => m.id)), markRead(id)]);
    return { conversation, messages, offers, warnings };
  }, id);

  const reloadRef = useRef(reload);
  useEffect(() => { reloadRef.current = reload; }, [reload]);
  useEffect(() => {
    const channel = supabase.channel(`chat:${id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, () => { setSuggestions([]); void reloadRef.current(); })
      // The safety check finishes a moment after the message arrives.
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'safety_checks' }, () => void reloadRef.current())
      // Also refresh after every (re)connection, to catch anything missed while offline.
      .subscribe((state) => { if (state === 'SUBSCRIBED') void reloadRef.current(); });
    return () => { void supabase.removeChannel(channel); };
  }, [id]);

  if (!data) return error ? <Notice title="Couldn’t load this chat" body={error} action="Try again" onAction={reload} /> : <Loading />;
  const { conversation: c, messages, offers, warnings } = data;
  if (!c) return <Notice title="Chat not available" />;
  const buyer = c.buyer_id === userId;
  const name = (buyer ? c.seller : c.buyer)?.display_name ?? 'Member';
  const open = c.listing?.status === 'active';

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    try { await task(); await reload(); } catch (e) { Alert.alert('That didn’t work', errorText(e)); }
    setBusy(false);
  }
  const send = () => run(async () => {
    if (offering) {
      const cents = parseMoney(text);
      if (!cents) throw { message: 'invalid_amount' };
      await makeOffer(id, cents);
      track('offer_made', {});
    } else await sendMessage(id, text);
    setText(''); setOffering(false); setSuggestions([]);
  });
  const suggest = () => run(async () => {
    if (!c.listing) return;
    const recent = messages.slice(0, 20).reverse().map((m) => ({ mine: m.sender_id === userId, content: m.body }));
    setSuggestions(await suggestReplies({ role: buyer ? 'buyer' : 'seller', item_title: c.listing.title, price_cents: c.listing.price_cents, messages: recent }));
  });

  const renderMessage = ({ item: m }: { item: Message }) => {
    const mine = m.sender_id === userId;
    // Only the first message of an offer carries buttons; the reply shares its offer_id.
    const offer = m.sender_id === c.buyer_id ? offers.find((o) => o.id === m.offer_id) : undefined;
    return (
      <View style={styles.message}>
      <View style={[styles.bubble, mine ? styles.mine : styles.theirs, { backgroundColor: mine ? theme.accent : theme.surface }]}>
        <T tone={mine ? 'onAccent' : 'text'} style={m.offer_id ? styles.bold : undefined} selectable>{m.body}</T>
        {offer && offer.status !== 'pending' ? <T v="small" tone={mine ? 'onAccent' : 'muted'}>{label(offer.status)}</T> : null}
        {offer?.status === 'pending' && !buyer ? (
          <Row style={styles.offer}>
            <Button kind="secondary" title="Decline" onPress={() => run(async () => { await respondToOffer(offer.id, false); track('offer_answered', { accepted: false }); })} disabled={busy} style={{ backgroundColor: theme.bg }} />
            <Button title="Accept" onPress={() => run(async () => { await respondToOffer(offer.id, true); track('offer_answered', { accepted: true }); })} disabled={busy || !open} />
          </Row>
        ) : null}
      </View>
      {warnings.has(m.id) ? <T v="small" tone="danger" style={styles.warning}>Be careful. Paying or chatting outside Loop is a common scam.</T> : null}
      </View>
    );
  };

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={styles.fill}>
      <Stack.Screen options={{ title: name }} />
      <View style={[styles.item, { borderColor: theme.line }]}>
        <T v="small" numberOfLines={1} style={styles.fill}>{c.listing?.title ?? 'Item no longer available'}</T>
        {c.listing ? <T v="small" style={styles.bold}>{open ? money(c.listing.price_cents) : label(c.listing.status)}</T> : null}
      </View>
      <FlatList inverted data={messages} keyExtractor={(m) => m.id} renderItem={renderMessage} contentContainerStyle={styles.list} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" />
      {!messages.length ? <T tone="muted" style={styles.hint}>Say hello, or ask about fit and condition.</T> : null}
      <SafeAreaView edges={['bottom']} style={[styles.composer, { borderColor: theme.line }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.tools}>
          {buyer && open ? <Chip title={offering ? 'Write a message' : 'Make an offer'} selected={offering} onPress={() => { setOffering(!offering); setText(''); }} /> : null}
          {messages.length && !offering && !busy ? <Chip title="Suggest replies" onPress={suggest} /> : null}
          {suggestions.map((s, i) => <Chip key={i} title={s} onPress={() => { setText(s); setOffering(false); }} />)}
        </ScrollView>
        <Row style={styles.inputRow}>
          <TextInput accessibilityLabel={offering ? 'Offer amount in dollars' : 'Message'} value={text} onChangeText={setText} multiline={!offering} maxLength={offering ? 8 : 2000} keyboardType={offering ? 'decimal-pad' : 'default'} placeholder={offering ? 'Amount in dollars' : 'Message'} placeholderTextColor={theme.muted} style={[styles.input, { color: theme.text, backgroundColor: theme.surface }]} />
          <Button title={offering ? 'Offer' : 'Send'} onPress={send} disabled={!text.trim()} busy={busy} />
        </Row>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bold: { fontWeight: '700' },
  item: { flexDirection: 'row', gap: 12, paddingHorizontal: GUTTER, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  list: { padding: GUTTER, gap: 8 },
  hint: { textAlign: 'center', padding: GUTTER },
  message: { gap: 4 },
  warning: { maxWidth: '82%', fontWeight: '600' },
  bubble: { maxWidth: '82%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, gap: 4 },
  mine: { alignSelf: 'flex-end', borderBottomRightRadius: 5 },
  theirs: { alignSelf: 'flex-start', borderBottomLeftRadius: 5 },
  offer: { marginTop: 6 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, paddingBottom: 8, gap: 10 },
  tools: { gap: 8, paddingHorizontal: GUTTER },
  inputRow: { paddingHorizontal: GUTTER, alignItems: 'flex-end' },
  input: { flex: 1, minHeight: 50, maxHeight: 130, borderRadius: RADIUS, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
});
