import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { registerDevice, removeDevice } from './api';

const KEY = 'push-token';
const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId;

// While the app is open, alerts slide in as a banner of its own, so the system one stays quiet.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export type PushResult = 'on' | 'denied' | 'unavailable';

/** Asks for permission and links this phone to the signed-in person. Call it only after a tap. */
export async function turnOnPush(): Promise<PushResult> {
  if (Platform.OS === 'web') return 'unavailable';
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Messages and alerts', importance: AndroidImportance.HIGH });
  if (!(await Notifications.requestPermissionsAsync()).granted) return 'denied';
  // Expo's push service needs a project ID, which exists once the app is set up for release.
  if (!projectId) return 'unavailable';
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  await registerDevice(data);
  await AsyncStorage.setItem(KEY, data);
  return 'on';
}

export async function turnOffPush() {
  const token = await AsyncStorage.getItem(KEY);
  if (!token) return;
  await removeDevice(token);
  await AsyncStorage.removeItem(KEY);
}

export const pushIsOn = async () => !!(await AsyncStorage.getItem(KEY)) && (await Notifications.getPermissionsAsync()).granted;
