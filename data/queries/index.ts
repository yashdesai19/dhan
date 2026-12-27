// TanStack Query hooks (spec §13, step 3). Screens only talk to these.
import { AppState } from 'react-native';
import { QueryClient, focusManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  accountsRepo,
  aiRepo,
  authRepo,
  booksRepo,
  budgetRepo,
  categoriesRepo,
  clientsRepo,
  goalsRepo,
  netWorthRepo,
  recurringRepo,
  profileRepo,
  readRepo,
  splitsRepo,
  transactionsRepo,
} from '@/data/repositories';
import type { CategoryPatch, NewBill, NewClient, RecurringPatch } from '@/data/repositories';
import type { Category, Client, GroupExpense, MonthKey, Transaction } from '@/types/domain';
import { qk, type QueryKeyName } from './keys';
import { refresh, refreshAccounts, refreshBook, refreshMoney, refreshSplits } from './refresh';

export { qk } from './keys';

/** Retry what might succeed next time (no network, server hiccup); never a rejected input. */
function shouldRetry(failures: number, error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  const retryable = code === undefined || code === 'offline' || code === 'failed';
  return retryable && failures < 2;
}

/** How long the on-device copy of the data stays usable; also how long queries stay cached. */
export const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        // Kept at least as long as the saved copy, so a cold start shows the last data at once
        gcTime: PERSIST_MAX_AGE_MS,
        retry: shouldRetry,
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
        // Offline, a browser would leave requests waiting without a word: let them fail and say so
        networkMode: 'always',
        refetchOnReconnect: true,
      },
      mutations: { retry: 0, networkMode: 'always' },
    },
  });
}

/** Refetch stale data when the app returns to the foreground (React Native has no window focus). */
export function bindAppFocus(): () => void {
  const sub = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
  return () => sub.remove();
}

// ---------------------------------------------------------------- reads

export const useUser = () => useQuery({ queryKey: qk.user, queryFn: readRepo.user });
export const useAccounts = () => useQuery({ queryKey: qk.accounts, queryFn: readRepo.accounts });
export const useBooks = () => useQuery({ queryKey: qk.books, queryFn: readRepo.books });
export const useCategories = () => useQuery({ queryKey: qk.categories, queryFn: readRepo.categories });
export const useClients = () => useQuery({ queryKey: qk.clients, queryFn: readRepo.clients });
export const useTransactions = () => useQuery({ queryKey: qk.transactions, queryFn: readRepo.transactions });
export const useBudgets = () => useQuery({ queryKey: qk.budgets, queryFn: readRepo.budgets });
export const usePeople = () => useQuery({ queryKey: qk.people, queryFn: readRepo.people });
export const useGroups = () => useQuery({ queryKey: qk.groups, queryFn: readRepo.groups });
export const useGroupExpenses = () =>
  useQuery({ queryKey: qk.groupExpenses, queryFn: readRepo.groupExpenses });
export const useSettlements = () => useQuery({ queryKey: qk.settlements, queryFn: readRepo.settlements });
export const useGoals = () => useQuery({ queryKey: qk.goals, queryFn: readRepo.goals });
export const useRecurring = () => useQuery({ queryKey: qk.recurring, queryFn: readRepo.recurring });
export const useAssets = () => useQuery({ queryKey: qk.assets, queryFn: readRepo.assets });
export const useLiabilities = () => useQuery({ queryKey: qk.liabilities, queryFn: readRepo.liabilities });
export const useAIResponses = () => useQuery({ queryKey: qk.aiResponses, queryFn: readRepo.aiResponses });
export const useDevices = () => useQuery({ queryKey: qk.devices, queryFn: readRepo.devices });
export const useRecentSearches = () =>
  useQuery({ queryKey: qk.recentSearches, queryFn: readRepo.recentSearches });

/** Closed-month history for Reports; fails when offline (OfflineError state). */
export function useHistory() {
  return useQuery({ queryKey: qk.history, queryFn: readRepo.history, retry: 0 });
}

// ---------------------------------------------------------------- invalidation (spec §13, step 4)

function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: QueryKeyName[]) => refresh(qc, ...keys);
}

export function useAddExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: transactionsRepo.addExpense,
    onSuccess: (t) => refreshMoney(qc, t.date),
  });
}
export function useAddIncome() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: transactionsRepo.addIncome,
    onSuccess: (t) => refreshMoney(qc, t.date),
  });
}
export function useAddTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: transactionsRepo.addTransfer,
    onSuccess: (t) => refreshMoney(qc, t.date),
  });
}
export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; patch: Parameters<typeof transactionsRepo.update>[1] }) =>
      transactionsRepo.update(v.id, v.patch),
    onSuccess: (t) => {
      // Still the list from before the change, so the month it moved out of is known too
      const before = qc.getQueryData<Transaction[]>(qk.transactions)?.find((x) => x.id === t.id);
      return refreshMoney(qc, t.date, before?.date);
    },
  });
}
export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: transactionsRepo.remove,
    onSuccess: (t) => refreshMoney(qc, t.date),
  });
}
export function useRestoreTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: transactionsRepo.restore,
    onSuccess: (t) => refreshMoney(qc, t.date),
  });
}
export function useAddRecentSearch() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: transactionsRepo.addRecentSearch,
    onSuccess: () => inv('recentSearches'),
  });
}

export function useUpsertAccount() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: accountsRepo.upsert, onSuccess: () => refreshAccounts(qc) });
}
export function useArchiveAccount() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: accountsRepo.archive, onSuccess: () => refreshAccounts(qc) });
}
export function useRestoreAccount() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: accountsRepo.restore, onSuccess: () => refreshAccounts(qc) });
}

export function useCreateBook() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: booksRepo.create,
    onSuccess: () => inv('books', 'accounts', 'categories'),
  });
}
export function useRenameBook() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { id: string; name: string }) => booksRepo.rename(v.id, v.name),
    onSuccess: () => inv('books', 'accounts'),
  });
}
/** Close a book (hide it and everything in it) or open it again. */
export function useSetBookClosed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; closed: boolean }) => booksRepo.setClosed(v.id, v.closed),
    onSuccess: () => refreshBook(qc),
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: categoriesRepo.create,
    onSuccess: (c) => {
      // Listed at once, so the entry being added can use it before the list is fetched again
      qc.setQueryData<Category[]>(qk.categories, (all) => all && [c, ...all.filter((x) => x.id !== c.id)]);
      return refresh(qc, 'categories');
    },
  });
}
/** Entries titled after the category are renamed along with it, so they are fetched again too. */
export function useUpdateCategory() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { id: string; patch: CategoryPatch }) => categoriesRepo.update(v.id, v.patch),
    onSuccess: () => inv('categories', 'transactions'),
  });
}
export function useSetCategoryRemoved() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { id: string; removed: boolean }) => categoriesRepo.setRemoved(v.id, v.removed),
    onSuccess: () => inv('categories'),
  });
}

export function useCreateClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: clientsRepo.create,
    onSuccess: (c) => {
      // Listed at once, so the entry being added can use it before the list is fetched again
      qc.setQueryData<Client[]>(qk.clients, (all) => all && [...all.filter((x) => x.id !== c.id), c]);
      return refresh(qc, 'clients');
    },
  });
}
/** Payments titled after the client are renamed along with it, so they are fetched again too. */
export function useUpdateClient() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { id: string; client: NewClient }) => clientsRepo.update(v.id, v.client),
    onSuccess: () => inv('clients', 'transactions'),
  });
}
export function useSetClientRemoved() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { id: string; removed: boolean }) => clientsRepo.setRemoved(v.id, v.removed),
    onSuccess: () => inv('clients'),
  });
}
/** Bill a client, or correct the bill whose id is given. */
export function useSaveBill() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { clientId: string; id?: string; bill: NewBill }) =>
      v.id ? clientsRepo.updateBill(v.clientId, v.id, v.bill) : clientsRepo.addBill(v.clientId, v.bill),
    onSuccess: () => inv('clients'),
  });
}
export function useRemoveBill() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { clientId: string; id: string }) => clientsRepo.removeBill(v.clientId, v.id),
    onSuccess: () => inv('clients'),
  });
}

export function useSetCategoryBudget(month: MonthKey) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (c: Parameters<typeof budgetRepo.setCategory>[1]) => budgetRepo.setCategory(month, c),
    onSuccess: () => inv('budgets'),
  });
}
export function useRemoveCategoryBudget(month: MonthKey) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => budgetRepo.removeCategory(month, id),
    onSuccess: () => inv('budgets'),
  });
}
export function useReplaceBudget(month: MonthKey) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (cats: Parameters<typeof budgetRepo.replace>[1]) => budgetRepo.replace(month, cats),
    onSuccess: () => inv('budgets'),
  });
}

export function useAddGroupExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: splitsRepo.addExpense,
    onSuccess: (e) => refreshSplits(qc, e.date),
  });
}
export function useRemoveGroupExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (e: GroupExpense) => splitsRepo.removeExpense(e.id),
    onSuccess: (_, e) => refreshSplits(qc, e.date),
  });
}
export function useAddGroupMember() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { groupId: string; email: string }) => splitsRepo.addMember(v.groupId, v.email),
    onSuccess: () => inv('groups', 'people'),
  });
}
export function useSettle() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: splitsRepo.settle, onSuccess: () => inv('settlements') });
}
export function useUndoSettlement() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: splitsRepo.undoSettlement, onSuccess: () => inv('settlements') });
}

export function useAddToGoal() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { goalId: string; amount: number; accountId: string }) =>
      goalsRepo.addContribution(v.goalId, v.amount, v.accountId),
    onSuccess: () => inv('goals'),
  });
}
export function useRemoveGoalContribution() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { goalId: string; contributionId: string }) =>
      goalsRepo.removeContribution(v.goalId, v.contributionId),
    onSuccess: () => inv('goals'),
  });
}

export function useCreateGroup() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: splitsRepo.createGroup, onSuccess: () => inv('groups', 'people') });
}
export function useCreateRecurring() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: recurringRepo.create, onSuccess: () => inv('recurring') });
}
export function useUpdateRecurring() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (v: { id: string; patch: RecurringPatch }) => recurringRepo.update(v.id, v.patch),
    onSuccess: () => inv('recurring'),
  });
}
export function useStopRecurring() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: recurringRepo.remove, onSuccess: () => inv('recurring') });
}
export function useAddHolding() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: netWorthRepo.add,
    onSuccess: () => inv('assets', 'liabilities', 'history'),
  });
}
export function useCreateGoal() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: goalsRepo.create, onSuccess: () => inv('goals') });
}
export function useConfirmReset() {
  return useMutation({
    mutationFn: (v: { code: string; password: string }) => authRepo.confirmReset(v.code, v.password),
  });
}

export function useUpdateProfile() {
  const inv = useInvalidate();
  return useMutation({ mutationFn: profileRepo.update, onSuccess: () => inv('user') });
}

// A new session must never show data cached for the previous one: drop the whole cache.
export function useSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { email: string; password: string }) => authRepo.signIn(v.email, v.password),
    onSuccess: () => qc.clear(),
  });
}
export function useSignUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { name: string; email: string; password: string }) =>
      authRepo.signUp(v.name, v.email, v.password),
    onSuccess: () => qc.clear(),
  });
}
/** Ends the session on the server and forgets this user's data on the device. */
export function useSignOut() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: authRepo.signOut, onSettled: () => qc.clear() });
}
/** Deletes the account on the server and forgets everything on the device. */
export function useDeleteAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => authRepo.deleteAccount(password),
    onSuccess: () => qc.clear(),
  });
}
export function useAskAI() {
  return useMutation({ mutationFn: (question: string) => aiRepo.ask(question) });
}
export function useRequestReset() {
  return useMutation({ mutationFn: (email: string) => authRepo.requestReset(email) });
}
