import { useState } from 'react';
import { Alert, ScrollView, StyleSheet } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Button, Loading, Notice, Row, T } from '@/components/ui';
import { blockedPeople, unblockUser } from '@/lib/api';
import { errorText } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { GUTTER } from '@/lib/theme';
import { feedChanged } from '@/lib/use-listings';
import { useLoad } from '@/lib/use-load';

export default function Blocked() {
  const { data, error, reload } = useLoad(blockedPeople, useUserId());
  const [busy, setBusy] = useState<string | null>(null);

  async function unblock(id: string) {
    setBusy(id);
    try {
      await unblockUser(id);
      feedChanged();
      await reload();
    } catch (e) {
      Alert.alert('Not unblocked', errorText(e));
    }
    setBusy(null);
  }

  if (!data) return error ? <Notice title="Couldn’t load blocked people" body={error} action="Try again" onAction={reload} /> : <Loading />;
  if (!data.length) return <Notice title="No one is blocked" body="To block a seller, open one of their items and tap “Report or block”." />;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <T tone="muted">You don’t see each other’s items and can’t message each other.</T>
      {data.map((p) => (
        <Row key={p.id}>
          <Avatar name={p.display_name} path={p.avatar_path} />
          <T numberOfLines={1} style={styles.fill}>{p.display_name}</T>
          <Button kind="secondary" title="Unblock" accessibilityLabel={`Unblock ${p.display_name}`} onPress={() => unblock(p.id)} busy={busy === p.id} disabled={!!busy} />
        </Row>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, content: { padding: GUTTER, gap: 14, paddingBottom: 48 } });
