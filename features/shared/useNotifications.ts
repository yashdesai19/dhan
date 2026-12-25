import { useMemo } from 'react';

import {
  useBudgets,
  useGroupExpenses,
  useGroups,
  usePeople,
  useRecurring,
  useSettlements,
} from '@/data/queries';
import { useReadStore } from '@/store/notifications';
import { usePrefsStore } from '@/store/prefs';
import type { AppNotification } from '@/types/domain';
import { buildNotifications } from '@/utils/notifications';
import { useMoneyData, useToday } from './hooks';

/** What needs attention, without the kinds switched off in Notifications. */
export function useNotifications() {
  const { today } = useToday();
  const money = useMoneyData('personal');
  const recurring = useRecurring();
  const budgets = useBudgets();
  const groups = useGroups();
  const groupExpenses = useGroupExpenses();
  const settlements = useSettlements();
  const people = usePeople();
  const notify = usePrefsStore((s) => s.notify);
  const read = useReadStore((s) => s.read);

  const all = useMemo(
    () =>
      buildNotifications({
        today,
        recurring: recurring.data ?? [],
        accounts: money.allAccounts,
        budgets: budgets.data ?? [],
        transactions: money.transactions,
        categories: money.categories,
        groups: groups.data ?? [],
        groupExpenses: groupExpenses.data ?? [],
        settlements: settlements.data ?? [],
        people: people.data ?? [],
      }),
    [
      today,
      money.allAccounts,
      money.transactions,
      money.categories,
      recurring.data,
      budgets.data,
      groups.data,
      groupExpenses.data,
      settlements.data,
      people.data,
    ],
  );
  const items = useMemo<AppNotification[]>(
    () => all.filter((n) => notify[n.kind]).map((n) => ({ ...n, unread: !read.includes(n.id) })),
    [all, notify, read],
  );
  return {
    items,
    unread: items.filter((n) => n.unread).length,
    loading: money.loading || recurring.isPending || budgets.isPending,
  };
}
