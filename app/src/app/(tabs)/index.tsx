import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SymbolView } from 'expo-symbols';

import { ConsentCard } from '@/components/consent-card';
import { ListingGrid } from '@/components/listing-grid';
import { Button, Chip, Loading, Notice, Row, T } from '@/components/ui';
import { useAlerts } from '@/lib/alerts';
import { label } from '@/lib/format';
import { GUTTER, useTheme } from '@/lib/theme';
import { CATEGORIES, type Category } from '@/lib/types';
import { useListings } from '@/lib/use-listings';

export default function Home() {
  const theme = useTheme();
  const { unread } = useAlerts();
  const [view, setView] = useState<'you' | 'new' | Category>('you');
  const category = view === 'you' || view === 'new' ? null : view;
  const { items, status, error, refresh, more, personal } = useListings({ category }, view === 'you');
  return (
    <SafeAreaView edges={['top']} style={styles.fill}>
      <ListingGrid
        listings={items}
        refreshing={status === 'refreshing'}
        onRefresh={refresh}
        onEnd={more}
        header={
          <View style={styles.header}>
            <View style={styles.top}>
              <T v="display" numberOfLines={1} style={styles.fill}>{view === 'you' ? 'For you' : category ? label(category) : 'Just in'}</T>
              <Row>
                <Pressable accessibilityRole="button" accessibilityLabel={unread ? `Alerts, ${unread} new` : 'Alerts'} onPress={() => router.push('/alerts')} style={({ pressed }) => [styles.bell, { backgroundColor: theme.surface, opacity: pressed ? 0.7 : 1 }]}>
                  <SymbolView name={{ ios: 'bell.fill', android: 'notifications', web: 'notifications' }} size={20} tintColor={theme.text} />
                  {unread ? <View style={[styles.count, { backgroundColor: theme.accent, borderColor: theme.bg }]}><T v="small" tone="onAccent" style={styles.countText}>{unread > 9 ? '9+' : unread}</T></View> : null}
                </Pressable>
                <Button title="Ask Loop" kind="secondary" onPress={() => router.push('/assistant')} />
              </Row>
            </View>
            <ConsentCard />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              <Chip title="For you" selected={view === 'you'} onPress={() => setView('you')} />
              <Chip title="Just in" selected={view === 'new'} onPress={() => setView('new')} />
              {CATEGORIES.map((c) => <Chip key={c} title={label(c)} selected={view === c} onPress={() => setView(view === c ? 'you' : c)} />)}
            </ScrollView>
            {view === 'you' && status === 'ready' && !personal && items.length ? <T v="small" tone="muted" style={styles.note}>Newest first for now. Open or save items you like, and this feed will follow your taste.</T> : null}
          </View>
        }
        empty={
          status === 'error' ? <Notice title="Couldn’t load items" body={error} action="Try again" onAction={refresh} />
          : status === 'loading' ? <Loading />
          : <Notice title={category ? `No ${category} listed yet` : 'Nothing listed yet'} body="Got something you never wear? List the first one." action="Sell an item" onAction={() => router.navigate('/sell')} />
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { gap: 14, paddingTop: 8 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingHorizontal: GUTTER },
  bell: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
  count: { position: 'absolute', top: -3, right: -3, minWidth: 23, height: 23, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  countText: { fontSize: 11, lineHeight: 14, fontWeight: '700' },
  note: { paddingHorizontal: GUTTER },
  chips: { gap: 8, paddingHorizontal: GUTTER },
});
