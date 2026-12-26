import { Image } from 'expo-image';
import { router } from 'expo-router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Loading, Notice, T } from '@/components/ui';
import { getConversations, isUnread, photoUrl } from '@/lib/api';
import { useUserId } from '@/lib/session';
import { GUTTER, useTheme } from '@/lib/theme';
import { useLoad } from '@/lib/use-load';

export default function Inbox() {
  const userId = useUserId();
  const theme = useTheme();
  const { data, error, reload } = useLoad(getConversations, userId);
  return (
    <SafeAreaView edges={['top']} style={styles.fill}>
      <FlatList
        data={data ?? []}
        keyExtractor={(c) => c.id}
        contentContainerStyle={styles.content}
        ListHeaderComponent={<T v="display" style={styles.header}>Inbox</T>}
        ListEmptyComponent={error ? <Notice title="Couldn’t load messages" body={error} action="Try again" onAction={reload} /> : data ? <Notice title="No messages yet" body="When you ask about an item, the conversation shows up here." /> : <Loading />}
        renderItem={({ item: c }) => {
          const unread = isUnread(c, userId);
          const name = (c.buyer_id === userId ? c.seller : c.buyer)?.display_name ?? 'Member';
          const photo = c.listing?.photos.find((p) => p.position === 0);
          return (
            <Pressable accessibilityRole="button" accessibilityLabel={`${unread ? 'Unread. ' : ''}${name}, ${c.listing?.title ?? 'item unavailable'}. ${c.last_message}`}
              onPress={() => router.push({ pathname: '/chat/[id]', params: { id: c.id } })} style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.surface : theme.bg }]}>
              <View style={[styles.photo, { backgroundColor: theme.surface }]}>{photo ? <Image source={photoUrl(photo.path)} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}</View>
              <View style={styles.fill}>
                <T v="heading" accessibilityRole="none" numberOfLines={1}>{name}</T>
                <T v="small" tone="muted" numberOfLines={1}>{c.listing?.title ?? 'Item no longer available'}</T>
                <T v="small" numberOfLines={1} style={unread && styles.bold}>{c.last_message}</T>
              </View>
              {unread ? <View style={[styles.dot, { backgroundColor: theme.accent }]} /> : null}
            </Pressable>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 120 },
  header: { paddingHorizontal: GUTTER, paddingTop: 8, paddingBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: GUTTER, paddingVertical: 10 },
  photo: { width: 60, height: 72, borderRadius: 10, overflow: 'hidden' },
  bold: { fontWeight: '700' },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
