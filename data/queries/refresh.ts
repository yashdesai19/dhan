// Which cached data to fetch again after a change. Shared by the hooks and the toast Undo actions.
import type { QueryClient } from '@tanstack/react-query';

import { today } from '@/mock/clock';
import { monthOf } from '@/utils/dates';
import { qk, type QueryKeyName } from './keys';

export const refresh = (qc: QueryClient, ...keys: QueryKeyName[]) =>
  Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: qk[k] })));

/**
 * After an entry changes. Pass every date it had or has: one in an earlier month also changes the
 * closed months in Reports and Budget, which are fetched separately. What clients have paid is the
 * sum of their entries.
 */
export function refreshMoney(qc: QueryClient, ...dates: (string | undefined)[]) {
  const current = monthOf(today());
  const past = dates.some((d) => !!d && monthOf(d) < current);
  return refresh(qc, 'transactions', 'accounts', 'clients', ...(past ? (['history'] as const) : []));
}

/** After a group expense comes or goes: the one you paid is an entry in your account too. */
export const refreshSplits = (qc: QueryClient, date?: string) =>
  Promise.all([refresh(qc, 'groupExpenses'), refreshMoney(qc, date)]);

/** After an account changes. Net worth at each past month end is worked back from the balances. */
export const refreshAccounts = (qc: QueryClient) => refresh(qc, 'accounts', 'history');

/** Everything that hides or shows a book's money. */
export const refreshBook = (qc: QueryClient) =>
  refresh(qc, 'books', 'accounts', 'transactions', 'recurring', 'history');
