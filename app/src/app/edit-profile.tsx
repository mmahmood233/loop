import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';

import { Avatar } from '@/components/avatar';
import { Brands, Sizes, Styles } from '@/components/taste';
import { Button, Field, Loading, Notice, Row, T } from '@/components/ui';
import { getProfile, getTaste, saveAvatar, saveName, saveTaste } from '@/lib/api';
import { errorText } from '@/lib/format';
import { askPhotoSource, pickPhotos } from '@/lib/photos';
import { useUserId } from '@/lib/session';
import { GUTTER } from '@/lib/theme';
import type { Taste } from '@/lib/types';
import { feedChanged } from '@/lib/use-listings';
import { useLoad } from '@/lib/use-load';

export default function EditProfile() {
  const userId = useUserId();
  const headerHeight = useHeaderHeight();
  const { data, error, reload } = useLoad(async () => {
    const [profile, taste] = await Promise.all([getProfile(userId), getTaste(userId)]);
    return { profile, taste };
  }, userId);
  // Edits sit on top of the saved values, so a refresh never wipes them.
  const [edits, setEdits] = useState<Partial<Taste> & { name?: string }>({});
  const [busy, setBusy] = useState<'picture' | 'save' | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  if (!data) return error ? <Notice title="Couldn’t load your profile" body={error} action="Try again" onAction={reload} /> : <Loading />;
  const { profile } = data;
  const { name = profile.display_name, ...changed } = edits;
  const taste: Taste = { ...data.taste, ...changed };

  async function setPicture(uri: string | null) {
    await saveAvatar(userId, uri, profile.avatar_path);
    await reload();
  }
  async function change() {
    const source = await askPhotoSource('Profile picture');
    if (!source) return;
    setBusy('picture');
    try {
      const [uri] = await pickPhotos(source === 'camera', { longest: 600, square: true });
      if (uri) await setPicture(uri);
    } catch (e) { Alert.alert('Picture not changed', errorText(e)); }
    setBusy(null);
  }
  async function remove() {
    setBusy('picture');
    try { await setPicture(null); } catch (e) { Alert.alert('Picture not removed', errorText(e)); }
    setBusy(null);
  }
  async function save() {
    if (!name.trim()) return setNameError('Enter the name buyers and sellers will see.');
    setBusy('save');
    try {
      if (name.trim() !== profile.display_name) await saveName(userId, name);
      await saveTaste(userId, taste);
      feedChanged();
      router.back();
    } catch (e) {
      Alert.alert('Changes not saved', errorText(e));
      setBusy(null);
    }
  }
  const onChange = (patch: Partial<Taste>) => setEdits((e) => ({ ...e, ...patch }));

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={styles.fill}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        <Row style={styles.picture}>
          <Avatar name={name} path={profile.avatar_path} size={88} />
          <View style={styles.buttons}>
            <Button kind="secondary" title={profile.avatar_path ? 'Change picture' : 'Add a picture'} onPress={change} busy={busy === 'picture'} disabled={!!busy} />
            {profile.avatar_path ? <Button kind="danger" title="Remove picture" onPress={remove} disabled={!!busy} /> : null}
          </View>
        </Row>
        <Field label="Your name" value={name} onChangeText={(text) => { setNameError(null); setEdits((e) => ({ ...e, name: text })); }} maxLength={40} autoComplete="name" error={nameError} />
        <T v="title" style={styles.section}>What you like</T>
        <Styles taste={taste} onChange={onChange} />
        <T v="title" style={styles.section}>Your sizes</T>
        <Sizes taste={taste} onChange={onChange} />
        <T v="title" style={styles.section}>Favourite brands</T>
        <Brands taste={taste} onChange={onChange} />
        <Button title="Save changes" onPress={save} busy={busy === 'save'} disabled={!!busy} style={styles.section} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: GUTTER, gap: 12, paddingBottom: 48 },
  picture: { gap: 16, marginBottom: 8 },
  buttons: { flex: 1, gap: 8 },
  section: { marginTop: 18 },
});
