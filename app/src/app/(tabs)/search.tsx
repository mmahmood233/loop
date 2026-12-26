import { useDeferredValue, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ListingGrid } from '@/components/listing-grid';
import { canSave, SaveSearch } from '@/components/save-search';
import { Chip, Field, Loading, Notice, T } from '@/components/ui';
import { label, money } from '@/lib/format';
import { GUTTER } from '@/lib/theme';
import { CATEGORIES, type Category } from '@/lib/types';
import { useListings } from '@/lib/use-listings';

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
  const { items, status, error, refresh, more } = useListings(useDeferredValue(filters));

  return (
    <SafeAreaView edges={['top']} style={styles.fill}>
      <View style={styles.header}>
        <T v="display">Search</T>
        <Field label="What are you looking for?" value={text} onChangeText={setText} placeholder="Black denim jacket" returnKeyType="search" clearButtonMode="while-editing" autoCorrect={false} onSubmitEditing={() => setQuery(text.trim())} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bar} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
        {PRICES.map((p) => <Chip key={p} title={`Under ${money(p)}`} selected={max === p} onPress={() => setMax(max === p ? null : p)} />)}
        {CATEGORIES.map((c) => <Chip key={c} title={label(c)} selected={category === c} onPress={() => setCategory(category === c ? null : c)} />)}
      </ScrollView>
      <ListingGrid
        listings={items}
        header={canSave(filters) ? <View style={styles.save}><SaveSearch filters={filters} from="search" /></View> : undefined}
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

const styles = StyleSheet.create({ fill: { flex: 1 }, header: { padding: GUTTER, paddingTop: 8, gap: 14 }, bar: { flexGrow: 0, flexShrink: 0, marginBottom: 14 }, save: { paddingHorizontal: GUTTER }, chips: { gap: 8, paddingHorizontal: GUTTER } });
