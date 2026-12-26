import * as ImagePicker from 'expo-image-picker';
import { Alert } from 'react-native';

import { preparePhoto } from './api';
import { UserError } from './format';

/** Takes or chooses photos and shrinks them. Returns an empty list if the person changes their mind. */
export async function pickPhotos(camera: boolean, { limit = 1, longest, square = false }: { limit?: number; longest?: number; square?: boolean } = {}) {
  if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new UserError('Camera access is off. Turn it on in Settings, or choose photos instead.');
  }
  try {
    const edit = square ? { allowsEditing: true, aspect: [1, 1] as [number, number] } : {};
    const picked = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, ...edit })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: limit > 1, selectionLimit: limit, quality: 1, ...edit });
    return picked.canceled ? [] : await Promise.all(picked.assets.map((a) => preparePhoto(a.uri, a.width, a.height, longest)));
  } catch {
    throw new UserError(camera ? 'The camera didn’t open. Choose a photo instead.' : 'That photo couldn’t be opened. Try another one.');
  }
}

/** Asks where the photo should come from. Resolves to null if the person cancels. */
export const askPhotoSource = (title: string) =>
  new Promise<'camera' | 'library' | null>((resolve) =>
    Alert.alert(title, undefined, [
      { text: 'Take photo', onPress: () => resolve('camera') },
      { text: 'Choose photo', onPress: () => resolve('library') },
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
    ], { cancelable: true, onDismiss: () => resolve(null) }));
