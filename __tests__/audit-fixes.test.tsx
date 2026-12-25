// What the audit of the whole app fixed, so it stays fixed.
import type { ReactElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createQueryClient } from '@/data/queries';
import { accountsRepo, profileRepo, readRepo, resetMockData } from '@/data/repositories';
import { AccountDetailScreen } from '@/features/accounts/AccountDetail';
import { AccountsScreen } from '@/features/accounts/Accounts';
import { CreateFirstAccountScreen } from '@/features/auth/Auth';
import { AddExpenseScreen } from '@/features/entry/Entry';
import { TransferScreen } from '@/features/entry/Transfer';
import { ProfileScreen } from '@/features/profile/Profile';
import { ReportsScreen } from '@/features/reports/Reports';
import { ActivityScreen } from '@/features/transactions/Activity';
import { EditTransactionScreen } from '@/features/transactions/Edit';
import { SearchScreen } from '@/features/transactions/Search';
import { db } from '@/mock/db';
import * as seed from '@/mock/seed';
import { initialEntry, useEntryDraftStore, useSplitDraftStore } from '@/store/drafts';
import { useFiltersStore } from '@/store/filters';
import { useReadStore } from '@/store/notifications';
import { usePrefsStore } from '@/store/prefs';
import { forgetUser } from '@/store/reset';
import { useToastStore } from '@/store/ui';
import { ThemeProvider } from '@/theme';
import type { Budget, Goal, Transaction } from '@/types/domain';
import { profitAndLoss } from '@/utils/books';
import { monthBudget, threeMonthAverage } from '@/utils/budget';
import { applyFilters, defaultFilters } from '@/utils/filters';
import { goalProgress } from '@/utils/goals';
import { buildNotifications, type NotificationData } from '@/utils/notifications';
import { upcomingSplit } from '@/utils/recurring';
import { accountActivity } from '@/utils/summary';
import { mockRouter } from '../jest.setup';

const TODAY = '2026-09-30';
const route = jest.requireMock('expo-router') as { useLocalSearchParams: () => Record<string, string> };
const open = (ui: ReactElement, params: Record<string, string> = {}) => {
  route.useLocalSearchParams = () => params;
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ThemeProvider forceScheme="light">{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
};
const press = (el: Parameters<typeof fireEvent.press>[0]) =>
  act(async () => {
    fireEvent.press(el);
  });
const spend = (date: string, amount: number, p: Partial<Transaction> = {}): Transaction => ({
  id: `${date}-${amount}`,
  type: 'expense',
  title: 'Shop',
  categoryId: 'food',
  accountId: 'hdfc',
  amount,
  date,
  repeats: 'never',
  ...p,
});
const failing = (what: 'transactions' | 'accounts') =>
  jest
    .spyOn(readRepo, what)
    .mockRejectedValue(Object.assign(new Error('You’re offline.'), { code: 'invalid' }) as never);

beforeEach(() => {
  resetMockData();
  forgetUser();
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());

describe('Budgets', () => {
  const budget = (month: string, rollover = false): Budget => ({
    month,
    categories: [{ categoryId: 'food', limit: 1000, rollover, warnAtPercent: 90 }],
  });

  it('carries what is left into the next month, and only that', () => {
    const all = [budget('2026-08', true), budget('2026-09')];
    const left = monthBudget(all, [spend('2026-08-05', 400)], '2026-09', TODAY);
    expect(left).toMatchObject({ limit: 1600 });
    const over = monthBudget(all, [spend('2026-08-05', 1500)], '2026-09', TODAY);
    expect(over).toMatchObject({ limit: 1000 });
  });

  it('is over as soon as a rupee too much is spent', () => {
    const s = monthBudget([budget('2026-09')], [spend('2026-09-05', 1001)], '2026-09', TODAY);
    expect(s?.categories[0]).toMatchObject({ tone: 'over', left: -1 });
  });

  it('averages the months the app was used, not the ones before', () => {
    const txs = [spend('2026-08-05', 3000), spend('2026-09-02', 100)];
    expect(threeMonthAverage([], txs, 'food', '2026-09', '2026-09-03')).toBe(3000);
  });
});

describe('Notifications', () => {
  const none: NotificationData = {
    today: TODAY,
    recurring: [],
    accounts: [],
    budgets: [],
    transactions: [],
    categories: [],
    groups: [],
    groupExpenses: [],
    settlements: [],
    people: [],
  };
  const rent = { ...seed.recurring[0]!, name: 'Rent', kind: 'bill' as const };

  it('lists bills due soon, not later ones', () => {
    const due = (nextDate: string) =>
      buildNotifications({ ...none, recurring: [{ ...rent, nextDate }] }).map((n) => n.title);
    expect(due('2026-10-01')).toEqual(['Rent due tomorrow']);
    expect(due('2026-09-28')).toEqual(['Rent was due']);
    expect(due('2026-10-20')).toEqual([]);
  });

  it('says nothing to someone with nothing going on', () => {
    expect(buildNotifications(none)).toEqual([]);
  });
});

it('a bill due today is among the next ones', () => {
  const bill = { ...seed.recurring[0]!, kind: 'bill' as const, nextDate: TODAY };
  expect(upcomingSplit([bill], TODAY, '2026-10').soon).toHaveLength(1);
});

it('a goal shows 100% only once it is reached', () => {
  const goal: Goal = {
    id: 'g',
    name: 'Trip',
    icon: 'plane',
    target: 10000,
    targetDate: '2026-09-01',
    createdAt: '2026-01-01',
    contributions: [{ id: 'c', amount: 9990, accountId: 'hdfc', date: '2026-02-01' }],
  };
  expect(goalProgress(goal, TODAY)).toMatchObject({ pct: 99, overdue: true });
});

describe('Your share of a group expense', () => {
  const villa = spend('2026-09-05', 1200, { type: 'split', categoryId: undefined, lentAmount: 900 });

  it('is spending in the statement, as it is in the totals', () => {
    expect(profitAndLoss([villa], '2026-09', [])).toMatchObject({ totalExpenses: 300, profit: -300 });
  });
  it('left the account in full', () => {
    expect(accountActivity([villa], 'hdfc', '2026-09').out).toBe(1200);
  });
});

it('filters on amounts with paise', () => {
  const txs = [spend('2026-09-01', 99.5), spend('2026-09-02', 100)];
  expect(applyFilters(txs, { ...defaultFilters, max: '₹99.50' }, TODAY).map((t) => t.amount)).toEqual([99.5]);
});

describe('When something can’t be loaded', () => {
  it('Activity says so rather than that there is nothing, and tries again', async () => {
    const load = failing('transactions');
    open(<ActivityScreen />);
    expect(await screen.findByText('Couldn’t load your transactions')).toBeTruthy();
    expect(screen.queryByText('No transactions yet')).toBeNull();
    load.mockResolvedValue(seed.transactions);
    await press(screen.getByText('Try again'));
    expect(await screen.findByText('Swiggy')).toBeTruthy();
  });

  it('Accounts and Reports say so too', async () => {
    failing('accounts');
    const accounts = open(<AccountsScreen />);
    expect(await screen.findByText('Couldn’t load your accounts')).toBeTruthy();
    accounts.unmount();
    open(<ReportsScreen />);
    expect(await screen.findByText('Couldn’t load your reports')).toBeTruthy();
    expect(screen.queryByText(/Last updated/)).toBeNull();
  });
});

describe('Adding an entry', () => {
  it('doesn’t save a note that was closed', async () => {
    useEntryDraftStore.getState().restore({ ...initialEntry, amount: '45.5' });
    open(<AddExpenseScreen />);
    await press(await screen.findByText('+ Note'));
    fireEvent.changeText(screen.getByLabelText('Note'), 'secret');
    await press(screen.getByText('− Note'));
    await press(screen.getByText('Save ₹45.5 · Food'));
    await waitFor(() => expect(useToastStore.getState().current?.message).toContain('₹45.50'));
    expect(db.get().transactions.find((t) => t.amount === 45.5)?.note).toBeUndefined();
  });

  it('takes the exact amount, note and account along to Split', async () => {
    useEntryDraftStore
      .getState()
      .restore({ ...initialEntry, amount: '99.99', note: 'Cab', accountId: 'sbi' });
    open(<AddExpenseScreen />);
    await waitFor(() => expect(screen.getByText('SBI Savings')).toBeTruthy());
    await press(screen.getByText('+ Split'));
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/add/split',
      params: { amount: '99.99', title: 'Cab', accountId: 'sbi' },
    });
    expect(useEntryDraftStore.getState().draft.amount).toBe('0');
  });

  it('starts a transfer from the account it was opened from', async () => {
    open(<TransferScreen />, { from: 'sbi' });
    expect(await screen.findByLabelText(/^FROM: SBI Savings/)).toBeTruthy();
  });

  it('tells why an entry can’t be edited', async () => {
    open(<EditTransactionScreen />, { id: 'gone' });
    expect(await screen.findByText('Entry not found')).toBeTruthy();
  });
});

it('says when an account can’t be archived', async () => {
  jest.spyOn(accountsRepo, 'archive').mockRejectedValue(new Error('Pay the card off first.'));
  open(<AccountDetailScreen />, { id: 'hdfc' });
  await press(await screen.findByText('Archive'));
  expect(await screen.findByText('Pay the card off first.')).toBeTruthy();
});

it('says how much of this month a merchant is, whatever was spent before', async () => {
  open(<SearchScreen />);
  fireEvent.changeText(screen.getByLabelText('Search transactions'), 'swiggy');
  expect(await screen.findByText('Swiggy is 33% of your food spending this month.')).toBeTruthy();
});

it('records what is owed on a first credit card as owed', async () => {
  const save = jest.spyOn(accountsRepo, 'upsert');
  open(<CreateFirstAccountScreen />);
  await press(screen.getByText('Credit card'));
  fireEvent.changeText(screen.getByLabelText('Account name'), 'Axis');
  fireEvent.changeText(screen.getByLabelText('Amount you owe'), '2500.75');
  await press(screen.getByText('Continue'));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0]![0]).toMatchObject({ type: 'credit', balance: -2500.75 });
});

it('keeps the typed name when the profile can’t be saved', async () => {
  jest.spyOn(profileRepo, 'update').mockRejectedValue(new Error('No connection.'));
  open(<ProfileScreen />);
  await screen.findByDisplayValue(seed.user.name);
  fireEvent.changeText(screen.getByLabelText('Full name'), 'Asha');
  await press(screen.getByText('Save'));
  expect(await screen.findByText('No connection.')).toBeTruthy();
  expect(screen.getByDisplayValue('Asha')).toBeTruthy();
  expect(screen.getByDisplayValue(seed.user.email)).toBeTruthy();
});

it('leaves nothing of one user for the next', () => {
  useEntryDraftStore.getState().patch({ amount: '500', note: 'Gift' });
  useSplitDraftStore.getState().patch({ title: 'Dinner' });
  useFiltersStore.getState().set({ range: 'All time' });
  useReadStore.getState().markRead(['due-1']);
  usePrefsStore.getState().set('activeBookId', 'shop');
  useToastStore.getState().show({ message: 'Saved', actionLabel: 'Undo' });
  forgetUser();
  expect(useEntryDraftStore.getState().draft).toEqual(initialEntry);
  expect(useSplitDraftStore.getState().draft.title).toBe('');
  expect(useFiltersStore.getState().filters).toEqual(defaultFilters);
  expect(useReadStore.getState().read).toEqual([]);
  expect(usePrefsStore.getState().activeBookId).toBe('personal');
  expect(useToastStore.getState().current).toBeNull();
});
