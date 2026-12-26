import { NativeTabs } from 'expo-router/native-tabs';

import { useTheme } from '@/lib/theme';

export default function TabsLayout() {
  const theme = useTheme();
  return (
    <NativeTabs tintColor={theme.accent} backgroundColor={theme.bg} indicatorColor={theme.surface} labelVisibilityMode="labeled">
      <NativeTabs.Trigger name="index"><NativeTabs.Trigger.Icon sf="house.fill" md="home" /><NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label></NativeTabs.Trigger>
      <NativeTabs.Trigger name="search"><NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" /><NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label></NativeTabs.Trigger>
      <NativeTabs.Trigger name="sell"><NativeTabs.Trigger.Icon sf="camera.fill" md="photo_camera" /><NativeTabs.Trigger.Label>Sell</NativeTabs.Trigger.Label></NativeTabs.Trigger>
      <NativeTabs.Trigger name="inbox"><NativeTabs.Trigger.Icon sf="bubble.left.fill" md="chat_bubble" /><NativeTabs.Trigger.Label>Inbox</NativeTabs.Trigger.Label></NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile"><NativeTabs.Trigger.Icon sf="person.fill" md="person" /><NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    </NativeTabs>
  );
}
