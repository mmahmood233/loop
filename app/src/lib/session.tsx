import type { Session } from '@supabase/supabase-js';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { hasBeenWelcomed } from './api';
import { supabase } from './supabase';

type SessionState = { session: Session | null; ready: boolean; welcomed: boolean; finishWelcome: () => void };
const SessionContext = createContext<SessionState>({ session: null, ready: false, welcomed: true, finishWelcome: () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ session: Session | null; ready: boolean }>({ session: null, ready: false });

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setState({ session, ready: true }));
    const app = AppState.addEventListener('change', (status) => {
      if (status === 'active') supabase.auth.startAutoRefresh();
      else supabase.auth.stopAutoRefresh();
    });
    return () => {
      data.subscription.unsubscribe();
      app.remove();
    };
  }, []);

  // New members see the welcome screens once. If we can't tell, for example offline, let them straight in.
  const userId = state.session?.user.id;
  const [welcome, setWelcome] = useState<{ userId: string; done: boolean } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let current = true;
    const slow = new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 4000));
    Promise.race([hasBeenWelcomed(userId), slow]).catch(() => true).then((done) => { if (current) setWelcome({ userId, done }); });
    return () => { current = false; };
  }, [userId]);
  const known = !userId || welcome?.userId === userId;

  return (
    <SessionContext value={{ session: state.session, ready: state.ready && known, welcomed: !!welcome?.done, finishWelcome: () => userId && setWelcome({ userId, done: true }) }}>
      {children}
    </SessionContext>
  );
}

export const useSession = () => use(SessionContext);

export function useUserId() {
  return useSession().session?.user.id ?? '';
}
