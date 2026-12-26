import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PriceCard } from '@/components/price-card';
import { Button, Chip, Field, Row, T } from '@/components/ui';
import { draftListing } from '@/lib/ai';
import { track } from '@/lib/analytics';
import { preparePhoto, publishListing } from '@/lib/api';
import { errorText, label, parseMoney } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { GUTTER, RADIUS } from '@/lib/theme';
import { CATEGORIES, CONDITIONS, type Category, type Condition, type ListingDraft } from '@/lib/types';

const EMPTY = { title: '', description: '', category: null as Category | null, brand: '', size: '', colour: '', condition: null as Condition | null, price: '' };
type Errors = Partial<Record<'photos' | 'title' | 'category' | 'condition' | 'price', string>>;
const UNSURE = 0.7;

export default function Sell() {
  const userId = useUserId();
  const [photos, setPhotos] = useState<string[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [confidence, setConfidence] = useState<ListingDraft['confidence'] | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<'photos' | 'ai' | 'publish' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Keep the written details if the app closes. Photos are temporary files, so they are not kept.
  const draftKey = `sell-draft:${userId}`;
  const restored = useRef(false);
  useEffect(() => {
    AsyncStorage.getItem(draftKey)
      .then((saved) => { if (saved) setForm((f) => (f === EMPTY ? { ...EMPTY, ...JSON.parse(saved) } : f)); })
      .catch(() => {})
      .finally(() => { restored.current = true; });
  }, [draftKey]);
  useEffect(() => {
    if (!restored.current) return;
    void (form === EMPTY ? AsyncStorage.removeItem(draftKey) : AsyncStorage.setItem(draftKey, JSON.stringify(form))).catch(() => {});
  }, [draftKey, form]);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  async function addPhotos(camera: boolean) {
    setProblem(null);
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      return setProblem('Camera access is off. Turn it on in Settings, or choose photos instead.');
    }
    setBusy('photos');
    try {
      const picked = camera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 4 - photos.length, quality: 1 });
      if (!picked.canceled) {
        const ready = await Promise.all(picked.assets.map((a) => preparePhoto(a.uri, a.width, a.height)));
        setPhotos((p) => [...p, ...ready].slice(0, 4));
        setErrors((e) => ({ ...e, photos: undefined }));
      }
    } catch {
      setProblem('That photo couldn’t be opened. Try another one.');
    }
    setBusy(null);
  }

  async function fill() {
    setBusy('ai');
    setProblem(null);
    try {
      const d = await draftListing(photos);
      const flaws = d.flaws.length ? `\n\nFlaws: ${d.flaws.join(', ')}.` : '';
      set({ title: d.title, description: (d.description + flaws).slice(0, 1000), category: d.category, brand: d.brand ?? '', size: d.size ?? '', colour: d.colour, condition: d.condition });
      setConfidence(d.confidence);
      setErrors({});
      track('ai_draft_used', { photo_count: photos.length, category: d.category });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setProblem(errorText(e));
    }
    setBusy(null);
  }

  async function publish() {
    const price = parseMoney(form.price);
    const found: Errors = {
      photos: photos.length ? undefined : 'Add at least one photo.',
      title: form.title.trim().length >= 3 ? undefined : 'Write a title with at least 3 characters.',
      category: form.category ? undefined : 'Choose a category.',
      condition: form.condition ? undefined : 'Choose a condition.',
      price: price && price >= 100 && price <= 1_000_000 ? undefined : 'Enter a price from $1 to $10,000.',
    };
    setErrors(found);
    if (Object.values(found).some(Boolean) || !form.category || !form.condition || !price) return;
    setBusy('publish');
    setProblem(null);
    try {
      const id = await publishListing(userId, {
        title: form.title.trim(), description: form.description.trim(), category: form.category, condition: form.condition, price_cents: price,
        brand: form.brand.trim() || null, size: form.size.trim() || null, colour: form.colour.trim() || null,
      }, photos);
      track('listing_published', { category: form.category, condition: form.condition, used_ai: !!confidence });
      setPhotos([]); setForm(EMPTY); setConfidence(null);
      router.push({ pathname: '/listing/[id]', params: { id } });
    } catch (e) {
      setProblem(errorText(e));
    }
    setBusy(null);
  }

  const priceInput = form.title.trim().length >= 3 && form.category && form.condition
    ? { title: form.title.trim(), category: form.category, brand: form.brand.trim() || null, size: form.size.trim() || null, condition: form.condition }
    : null;
  const check = (field: keyof ListingDraft['confidence']) => (confidence && confidence[field] < UNSURE ? 'Please check this one.' : null);

  return (
    <SafeAreaView edges={['top']} style={styles.fill}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          <T v="display">Sell an item</T>
          {photos.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>
              {photos.map((uri, i) => (
                <Pressable key={uri} accessibilityRole="button" accessibilityLabel={`Photo ${i + 1} of ${photos.length}. Remove`} disabled={!!busy}
                  onPress={() => Alert.alert('Remove this photo?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => setPhotos((p) => p.filter((x) => x !== uri)) }])}>
                  <Image source={uri} style={styles.photo} contentFit="cover" />
                </Pressable>
              ))}
            </ScrollView>
          ) : <T tone="muted">Start with a clear photo of the whole item. Add up to four, including any labels or marks.</T>}
          {photos.length < 4 ? (
            <Row>
              <Button title="Take photo" kind={photos.length ? 'secondary' : 'primary'} onPress={() => addPhotos(true)} disabled={!!busy} style={styles.fill} />
              <Button title="Choose photos" kind="secondary" onPress={() => addPhotos(false)} busy={busy === 'photos'} disabled={!!busy} style={styles.fill} />
            </Row>
          ) : null}
          {errors.photos ? <T v="small" tone="danger">{errors.photos}</T> : null}
          {photos.length ? <Button title={busy === 'ai' ? 'Reading your photos' : confidence ? 'Fill in again' : 'Fill in the details for me'} onPress={fill} busy={busy === 'ai'} disabled={!!busy} kind={confidence ? 'secondary' : 'primary'} /> : null}
          {problem ? <T tone="danger" accessibilityLiveRegion="polite">{problem}</T> : null}

          <Animated.View key={confidence ? 'filled' : 'manual'} entering={confidence ? FadeInDown.duration(350).reduceMotion(ReduceMotion.System) : undefined} style={styles.form}>
            {confidence ? <T tone="muted">Check the details before you publish. AI can get things wrong.</T> : null}
            <Field label="Title" value={form.title} onChangeText={(title) => set({ title })} maxLength={80} error={errors.title} placeholder="Blue canvas sneakers" />
            <Choices title="Category" values={CATEGORIES} value={form.category} onChange={(category) => set({ category })} error={errors.category} hint={check('category')} />
            <Choices title="Condition" values={CONDITIONS} value={form.condition} onChange={(condition) => set({ condition })} error={errors.condition} hint={check('condition')} />
            <Row style={styles.pair}>
              <View style={styles.fill}><Field label="Brand" value={form.brand} onChangeText={(brand) => set({ brand })} maxLength={60} autoCorrect={false} spellCheck={false} autoCapitalize="words" placeholder="Optional" hint={check('brand')} /></View>
              <View style={styles.fill}><Field label="Size" value={form.size} onChangeText={(size) => set({ size })} maxLength={20} autoCorrect={false} spellCheck={false} autoCapitalize="characters" placeholder="Optional" hint={check('size')} /></View>
            </Row>
            <Field label="Colour" value={form.colour} onChangeText={(colour) => set({ colour })} maxLength={30} hint={check('colour')} placeholder="Optional" />
            <Field label="Description" value={form.description} onChangeText={(description) => set({ description })} multiline maxLength={1000} placeholder="Fit, fabric, wear and anything a buyer should know" />
            <PriceCard input={priceInput} onUse={(cents) => { set({ price: String(cents / 100) }); setErrors((e) => ({ ...e, price: undefined })); }} />
            <Field label="Price in US dollars" value={form.price} onChangeText={(price) => set({ price })} keyboardType="decimal-pad" error={errors.price} placeholder="25" />
            <Button title="Publish" onPress={publish} busy={busy === 'publish'} disabled={!!busy} />
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Choices<V extends string>({ title, values, value, onChange, error, hint }: { title: string; values: readonly V[]; value: V | null; onChange: (v: V) => void; error?: string; hint?: string | null }) {
  return (
    <View style={styles.choices}>
      <T v="small" style={styles.bold}>{title}</T>
      <View style={styles.wrap}>{values.map((v) => <Chip key={v} title={label(v)} selected={v === value} onPress={() => onChange(v)} />)}</View>
      {error ? <T v="small" tone="danger">{error}</T> : hint ? <T v="small" tone="muted">{hint}</T> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: GUTTER, paddingTop: 8, paddingBottom: 120, gap: 16 },
  photos: { gap: 10 },
  photo: { width: 150, height: 188, borderRadius: RADIUS },
  form: { gap: 18, marginTop: 8 },
  pair: { alignItems: 'flex-start' },
  choices: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  bold: { fontWeight: '600' },
});
