import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import { refresh } from '@/data/queries/refresh';
import { recurringRepo } from '@/data/repositories';
import { today } from '@/mock/clock';
import { useToastStore } from '@/store/ui';
import { plural } from '@/utils/format';

/**
 * Adds the entries of repeating payments that have come due, once a day when the app is opened. The
 * server never adds the same one twice, so it is safe to ask from two phones at once.
 */
export function useBookDue() {
  const qc = useQueryClient();
  const show = useToastStore((s) => s.show);
  useEffect(() => {
    let checked = '';
    const check = async () => {
      const day = today();
      if (checked === day) return;
      checked = day;
      try {
        const added = await recurringRepo.bookDue();
        if (added === 0) return;
        await refresh(qc, 'transactions', 'accounts', 'history', 'recurring');
        show({ message: `${plural(added, 'repeating entry', 'repeating entries')} added` });
      } catch {
        // No connection: ask again the next time the app is opened
        checked = '';
      }
    };
    void check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void check();
    });
    return () => sub.remove();
  }, [qc, show]);
}
