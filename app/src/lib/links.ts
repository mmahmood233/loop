import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';

let openedInitialLink = false;

/** Only item and chat pages can be opened from outside. Anything else is ignored. */
export function pageFrom(link: unknown) {
  const match = typeof link === 'string' ? /(?:^|\/)(listing|chat)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?(?:\?.*)?$/i.exec(link) : null;
  return match ? { pathname: match[1] === 'chat' ? ('/chat/[id]' as const) : ('/listing/[id]' as const), params: { id: match[2] } } : null;
}

/** Opens the page behind a tapped notification, and the link that started the app, once the person is signed in. */
export function useOutsideLinks(signedIn: boolean) {
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!signedIn || !response) return;
    const page = pageFrom(response.notification.request.content.data?.url);
    Notifications.clearLastNotificationResponse();
    if (page) router.push(page);
  }, [signedIn, response]);
  useEffect(() => {
    if (!signedIn || openedInitialLink) return;
    openedInitialLink = true;
    // The router can't open this link itself, because it arrives before we know who is signed in.
    Linking.getInitialURL().then((url) => { const page = pageFrom(url); if (page) router.push(page); }).catch(() => {});
  }, [signedIn]);
}
