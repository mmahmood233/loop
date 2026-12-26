import { Image } from 'expo-image';
import { useDeferredValue, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ListingGrid } from '@/components/listing-grid';
import { canSave, SaveSearch } from '@/components/save-search';
import { Button, Chip, Field, Loading, Notice, Row, T } from '@/components/ui';
import { photoSearch } from '@/lib/ai';
import { track } from '@/lib/analytics';
import { listingsByIds } from '@/lib/api';
import { errorText, label, money } from '@/lib/format';
import { askPhotoSource, pickPhotos } from '@/lib/photos';
import { GUTTER } from '@/lib/theme';
import { CATEGORIES, type Category } from '@/lib/types';
import { useListings } from '@/lib/use-listings';
import { useLoad } from '@/lib/use-load';

const PRICES = [2500, 5000, 10000];

export default function Search() {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | null>(null);
  const [max, setMax] = useState<number | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(timer);
  }, [text]);
  const filters = { query, category, max_price_cents: max };
  const words = useListings(useDeferredValue(filters));

  const [photo, setPhoto] = useState<string | null>(null);
  const looks = useLoad(async () => {
    if (!photo) return [];
    const found = await listingsByIds(await photoSearch(photo, category));
    track('photo_search', { item_count: found.length });
    return found;
  }, `${photo}:${category}`);
  async function byPhoto() {
    const source = await askPhotoSource('Search by photo');
    if (!source) return;
    try {
      const [uri] = await pickPhotos(source === 'camera', { longest: 800 });
      if (uri) { setText(''); setQuery(''); setPhoto(uri); }
    } catch (e) { Alert.alert('Photo not used', errorText(e)); }
  }
  const { items, status, error, refresh, more } = photo
    ? { items: (looks.data ?? []).filter((l) => !max || l.price_cents <= max), status: looks.data ? 'ready' : looks.error ? 'error' : 'loading', error: looks.error, refresh: looks.reload, more: undefined }
    : words;

  return (
    <SafeAreaView edges={['top']} style={styles.fill}>
      <View style={styles.header}>
        <T v="display">Search</T>
        <Field label="What are you looking for?" value={text} onChangeText={(t) => { setText(t); if (t) setPhoto(null); }} placeholder="Black denim jacket" returnKeyType="search" clearButtonMode="while-editing" autoCorrect={false} onSubmitEditing={() => setQuery(text.trim())} />
        {photo ? (
          <Row>
            <Image source={photo} style={styles.photo} contentFit="cover" accessibilityLabel="Your photo" />
            <View style={styles.fill}><T v="heading">Closest matches</T>{category ? null : <T v="small" tone="muted">Choose a category to narrow them down.</T>}</View>
            <Button kind="secondary" title="Clear" accessibilityLabel="Clear photo" onPress={() => setPhoto(null)} />
          </Row>
        ) : <Button kind="secondary" title="Search by photo" onPress={byPhoto} />}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bar} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
        {PRICES.map((p) => <Chip key={p} title={`Under ${money(p)}`} selected={max === p} onPress={() => setMax(max === p ? null : p)} />)}
        {CATEGORIES.map((c) => <Chip key={c} title={label(c)} selected={category === c} onPress={() => setCategory(category === c ? null : c)} />)}
      </ScrollView>
      <ListingGrid
        listings={items}
        header={!photo && canSave(filters) ? <View style={styles.save}><SaveSearch filters={filters} from="search" /></View> : undefined}
        onEnd={more}
        empty={
          status === 'error' ? <Notice title="Search didn’t work" body={error} action="Try again" onAction={refresh} />
          : status === 'loading' ? <Loading />
          : <Notice title="No matches" body="Try fewer words, or remove a filter." />
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, photo: { width: 54, height: 66, borderRadius: 10 }, header: { padding: GUTTER, paddingTop: 8, gap: 14 }, bar: { flexGrow: 0, flexShrink: 0, marginBottom: 14 }, save: { paddingHorizontal: GUTTER }, chips: { gap: 8, paddingHorizontal: GUTTER } });
