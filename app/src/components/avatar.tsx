import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { avatarUrl } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { T } from './ui';

/** A profile picture, or the first letter of the name when there is none. */
export function Avatar({ name, path, size = 40 }: { name: string; path?: string | null; size?: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: theme.surface }]}>
      {path
        ? <Image source={avatarUrl(path)} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} accessibilityLabel={`${name}’s picture`} />
        : <T accessibilityElementsHidden importantForAccessibility="no" style={{ fontSize: size * 0.42, lineHeight: size * 0.56, fontWeight: '700' }}>{name.trim().charAt(0).toUpperCase() || ' '}</T>}
    </View>
  );
}

const styles = StyleSheet.create({ circle: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' } });
