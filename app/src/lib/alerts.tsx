import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { getAlerts, unreadAlerts } from './api';
import { useUserId } from './session';
import { supabase } from './supabase';
import type { Alert } from './types';

type AlertState = { unread: number; latest: Alert | null; refresh: () => Promise<void>; dismiss: () => void };
const AlertContext = createContext<AlertState>({ unread: 0, latest: null, refresh: async () => {}, dismiss: () => {} });
export const useAlerts = () => use(AlertContext);

/** Keeps the unread count current, and offers the newest alert as a banner when it arrives. */
export function AlertProvider({ children }: { children: ReactNode }) {
  const userId = useUserId();
  const [unread, setUnread] = useState(0);
  const [latest, setLatest] = useState<Alert | null>(null);
  const user = useRef(userId);
  useEffect(() => { user.current = userId; }, [userId]);

  const refresh = useCallback(async () => {
    const count = userId ? await unreadAlerts().catch(() => null) : 0;
    if (count !== null && user.current === userId) setUnread(count);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel(`alerts:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (change) => {
        void refresh();
        const row = change.new as { id?: string; read_at?: string | null };
        if (!row.id || row.read_at) return;
        getAlerts().then((all) => { if (user.current === userId) setLatest(all.find((a) => a.id === row.id && !a.read_at) ?? null); }).catch(() => {});
      })
      .subscribe((state) => { if (state === 'SUBSCRIBED') void refresh(); });
    return () => { setLatest(null); setUnread(0); void supabase.removeChannel(channel); };
  }, [userId, refresh]);

  return <AlertContext value={{ unread, latest, refresh, dismiss: () => setLatest(null) }}>{children}</AlertContext>;
}
