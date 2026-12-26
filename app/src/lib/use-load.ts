import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { errorText } from './format';

/** Loads data whenever the screen gains focus, keeping old data visible while it refreshes. */
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key });
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const run = ++latest.current;
    try {
      const data = await load();
      if (run === latest.current) setState({ key, data });
    } catch (error) {
      if (run === latest.current) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: errorText(error) }));
    }
    // `key` stands for everything `load` depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useFocusEffect(useCallback(() => {
    void reload();
    return () => { latest.current++; };
  }, [reload]));

  const current = state.key === key ? state : { key };
  return { data: current.data as T | undefined, error: current.error as string | undefined, reload };
}
