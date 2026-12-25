import { useCallback, useMemo } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';

import { useAccounts, useBooks, useCategories, useHistory, useTransactions } from '@/data/queries';
import { today } from '@/mock/clock';
import { useFiltersStore } from '@/store/filters';
import { usePrefsStore } from '@/store/prefs';
import type { Account, Book, Category, ID } from '@/types/domain';
import { ALL_BOOKS_ID, PERSONAL_BOOK, PERSONAL_BOOK_ID, bookHistory, scopeToBook } from '@/utils/books';
import { monthOf } from '@/utils/dates';

export function useToday(): { today: string; month: string } {
  const t = today();
  return { today: t, month: monthOf(t) };
}

/** The book the app is showing. One that was closed or no longer exists falls back to Personal. */
export function useActiveBook() {
  const saved = usePrefsStore((s) => s.activeBookId);
  const business = useBooks().data;
  return useMemo(() => {
    const books: Book[] = [PERSONAL_BOOK, ...(business ?? []).filter((b) => !b.closed)];
    const closed = (business ?? []).filter((b) => b.closed);
    const hasBusiness = books.length > 1;
    const book = books.find((b) => b.id === saved);
    const id = saved === ALL_BOOKS_ID && hasBusiness ? ALL_BOOKS_ID : (book?.id ?? PERSONAL_BOOK_ID);
    return { id, book, books, closed, hasBusiness, isBusiness: book?.kind === 'business' };
  }, [saved, business]);
}

/** Shows another book. Filters on one book's accounts and categories would hide all of the next. */
export function useSwitchBook() {
  const set = usePrefsStore((s) => s.set);
  const setFilters = useFiltersStore((s) => s.set);
  return useCallback(
    (id: ID) => {
      set('activeBookId', id);
      setFilters({ accountIds: [], categoryIds: [] });
    },
    [set, setFilters],
  );
}

/**
 * What went wrong where there is nothing to show. When a refresh fails, the data from before is still
 * on the screen, and that beats an error page.
 */
const loadError = (...queries: UseQueryResult<unknown>[]): Error | null =>
  queries.find((q) => q.isLoadingError)?.error ?? null;

/** Which money a screen reads: the book on show, every book, or Personal alone (budgets). */
export type MoneyScope = 'active' | 'all' | 'personal';

/** Accounts, categories and transactions — the base data most money screens read together. */
export function useMoneyData(scope: MoneyScope = 'active') {
  const accounts = useAccounts();
  const categories = useCategories();
  const transactions = useTransactions();
  const active = useActiveBook();
  const bookId = scope === 'all' ? ALL_BOOKS_ID : scope === 'personal' ? PERSONAL_BOOK_ID : active.id;
  const scoped = useMemo(
    () => scopeToBook(accounts.data ?? [], transactions.data ?? [], bookId),
    [accounts.data, transactions.data, bookId],
  );
  const loading = accounts.isPending || categories.isPending || transactions.isPending;
  const error = loadError(accounts, categories, transactions);
  const refreshing = accounts.isRefetching || transactions.isRefetching;
  const { refetch: refetchAccounts } = accounts;
  const { refetch: refetchCategories } = categories;
  const { refetch: refetchTransactions } = transactions;
  const refetch = useCallback(
    () => Promise.all([refetchAccounts(), refetchCategories(), refetchTransactions()]),
    [refetchAccounts, refetchCategories, refetchTransactions],
  );
  // One object until something in it changes, so what a screen works out from it is kept as well
  return useMemo(
    () => ({
      accounts: scoped.accounts,
      /** Every book's accounts, for naming the other end of a transfer between books. */
      allAccounts: accounts.data ?? [],
      /** Every book's categories, removed ones too: entries keep showing the one they had. */
      categories: categories.data ?? [],
      transactions: scoped.transactions,
      loading,
      /** Set only when there is nothing to show. */
      error,
      refetch,
      refreshing,
    }),
    [scoped, accounts.data, categories.data, loading, error, refetch, refreshing],
  );
}

/**
 * Closed months for one book. The server's history mixes every book, so once a business exists a
 * single book's history is rebuilt from its own transactions. Net worth stays zero in that case.
 */
export function useScopedHistory(scope: Exclude<MoneyScope, 'all'> = 'active') {
  const server = useHistory();
  const { hasBusiness, id } = useActiveBook();
  const money = useMoneyData(scope);
  const { transactions } = money;
  const { month } = useToday();
  const single = hasBusiness && (scope === 'personal' || id !== ALL_BOOKS_ID);
  const data = useMemo(
    () => (single ? bookHistory(transactions, month) : server.data),
    [single, transactions, month, server.data],
  );
  return {
    data,
    /** True only when there are no months to show at all. */
    isError: single ? !!money.error : server.isLoadingError,
    isPending: single ? money.loading : server.isPending,
    isRefetching: server.isRefetching,
    refetch: server.refetch,
    /** False when this history has no net-worth figures. */
    hasNetWorth: !single,
  };
}

export function useLookup(accounts: readonly Account[], categories: readonly Category[]) {
  return useMemo(
    () => ({
      account: (id?: ID) => accounts.find((a) => a.id === id),
      category: (id?: ID) => categories.find((c) => c.id === id),
    }),
    [accounts, categories],
  );
}
