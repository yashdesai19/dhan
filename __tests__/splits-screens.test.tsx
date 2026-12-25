// Splitting costs, screen by screen, and the sums behind it: nothing may be counted twice, lose its
// paise, or stay owed after it was paid.
import type { ReactElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createQueryClient } from '@/data/queries';
import { resetMockData, splitsRepo, transactionsRepo } from '@/data/repositories';
import { AddSplitScreen } from '@/features/splits/AddSplit';
import { GroupDetailScreen } from '@/features/splits/GroupDetail';
import { SettleUpSheet } from '@/features/splits/SettleUp';
import { SplitsScreen } from '@/features/splits/Splits';
import { TransactionDetailScreen } from '@/features/transactions/Detail';
import { mockConfig } from '@/mock/config';
import { db } from '@/mock/db';
import { useSplitDraftStore } from '@/store/drafts';
import { useToastStore } from '@/store/ui';
import { ThemeProvider } from '@/theme';
import type { GroupExpense, Settlement } from '@/types/domain';
import { computeShares, groupPosition, overallPosition, sumShares } from '@/utils/splits';
import { mockRouter } from '../jest.setup';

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
const toast = () => useToastStore.getState().current;
const balance = (id: string) => db.get().accounts.find((a) => a.id === id)!.balance;
const overall = () => overallPosition(db.get().groupExpenses, db.get().settlements, 'me');

beforeEach(() => {
  resetMockData();
  useSplitDraftStore.getState().reset();
  useToastStore.setState({ current: null });
  jest.clearAllMocks();
});

describe('The sums', () => {
  const ids = ['me', 'aman', 'rahul', 'karan'];

  it('splits paise too, and always adds up to the total', () => {
    expect(computeShares('equal', { amount: 450.5, memberIds: ids })).toEqual({
      me: 112.63,
      aman: 112.63,
      rahul: 112.62,
      karan: 112.62,
    });
    for (const amount of [0.03, 1, 99.99, 100, 450.5, 1234.56]) {
      const input = {
        amount,
        memberIds: ids,
        percent: { me: 33, aman: 33, rahul: 17, karan: 17 },
        shares: { me: 3, aman: 2, rahul: 1, karan: 1 },
      };
      for (const method of ['equal', 'percent', 'shares'] as const)
        expect([method, sumShares(computeShares(method, input))]).toEqual([method, amount]);
    }
  });

  it('gives 33, 33 and 34 percent of ₹50 without a rupee too many', () => {
    const shares = computeShares('percent', {
      amount: 50,
      memberIds: ['a', 'b', 'c'],
      percent: { a: 33, b: 33, c: 34 },
    });
    expect(sumShares(shares)).toBe(50);
    // Not all given out yet: that has to show
    const partly = computeShares('percent', { amount: 50, memberIds: ['a', 'b'], percent: { a: 50 } });
    expect(sumShares(partly)).toBe(25);
  });

  it('leaves no crumbs behind when everything is paid back', () => {
    const paid = (amount: number, i: number): GroupExpense => ({
      id: `e${i}`,
      groupId: 'g',
      title: 'Tea',
      icon: 'receipt',
      amount,
      paidBy: 'me',
      method: 'exact',
      shares: { aman: amount },
      date: '2026-09-01',
    });
    const back: Settlement = {
      id: 's',
      fromId: 'aman',
      toId: 'me',
      amount: 0.3,
      method: 'upi',
      date: '2026-09-02',
    };
    // 0.1 + 0.2 is not quite 0.3 to a computer
    const p = overallPosition([paid(0.1, 1), paid(0.2, 2)], [back], 'me');
    expect(p).toEqual({ byPerson: { aman: 0 }, owed: 0, owe: 0, net: 0 });
  });

  it('counts payments in the groups they were for', async () => {
    const group = (id: string) =>
      groupPosition(db.get().groupExpenses, id, 'me', db.get().settlements).byPerson;
    const karan = overall().byPerson.karan!;
    expect(karan).toBe(-1000);
    const before = { goa: group('goa').karan!, flat: group('flat').karan! };
    expect(before.goa + before.flat).toBe(karan);

    // Part of it: what is left in the groups is what is left in all
    await splitsRepo.settle({ withId: 'karan', amount: 400, method: 'upi', direction: 'pay' });
    expect((group('goa').karan ?? 0) + (group('flat').karan ?? 0)).toBe(-600);
    // All of it: nobody owes anything in any group
    await splitsRepo.settle({ withId: 'karan', amount: 600, method: 'upi', direction: 'pay' });
    expect(overall().byPerson.karan).toBe(0);
    expect([group('goa').karan, group('flat').karan]).toEqual([0, 0]);
    // The others are as they were
    expect(group('goa').aman).toBe(groupPosition(db.get().groupExpenses, 'goa', 'me').byPerson.aman);
  });
});

describe('Split this', () => {
  const spend = () =>
    transactionsRepo.addExpense({
      amount: 450.5,
      title: 'Dinner',
      categoryId: 'food',
      accountId: 'sbi',
      date: '2026-09-12',
      note: 'Fish',
    });

  it('passes on the expense, its account and its paise', async () => {
    const t = await spend();
    open(<TransactionDetailScreen />, { id: t.id });
    await press(await screen.findByRole('button', { name: 'Split this' }));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/add/split',
      params: { amount: '450.5', title: 'Dinner', accountId: 'sbi', replacesId: t.id },
    });
  });

  it('takes the place of the expense, and Undo puts it back', async () => {
    const start = balance('sbi');
    const t = await spend();
    const net = overall().net;
    open(<AddSplitScreen />, { amount: '450.5', title: 'Dinner', accountId: 'sbi', replacesId: t.id });
    expect(await screen.findByText(/^This takes the place of your ₹450.50 expense “Dinner”/)).toBeTruthy();
    expect(await screen.findByLabelText('Karan, ₹112.62')).toBeTruthy();
    expect(screen.getByText('₹450.50 of ₹450.50 assigned ✓')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save split' }));

    await waitFor(() => expect(toast()?.message).toBe('Split saved in Goa Trip'));
    // The money left the account once, on the day it did
    expect(balance('sbi')).toBe(start - 450.5);
    expect(db.get().transactions.some((x) => x.id === t.id)).toBe(false);
    expect(db.get().transactions[0]).toMatchObject({
      type: 'split',
      amount: 450.5,
      lentAmount: 337.87,
      accountId: 'sbi',
      date: '2026-09-12',
      note: 'Fish',
    });
    expect(overall().net).toBe(Math.round((net + 337.87) * 100) / 100);

    await act(async () => toast()?.onAction?.());
    await waitFor(() => expect(mockRouter.push).toHaveBeenLastCalledWith('/add/split'));
    expect(balance('sbi')).toBe(start - 450.5);
    expect(overall().net).toBe(net);
    expect(db.get().transactions.filter((x) => x.title === 'Dinner')).toMatchObject([
      { type: 'expense', amount: 450.5, date: '2026-09-12' },
    ]);
  });

  it('is forgotten when the form is left, so the next split replaces nothing', async () => {
    const t = await spend();
    const form = open(<AddSplitScreen />, { amount: '450.5', title: 'Dinner', replacesId: t.id });
    await screen.findByText(/^This takes the place of/);
    form.unmount();
    open(<AddSplitScreen />);
    expect(await screen.findByText('Goa Trip')).toBeTruthy();
    expect(screen.queryByText(/^This takes the place of/)).toBeNull();
    expect(useSplitDraftStore.getState().draft.amount).toBe('');
  });
});

describe('Split expense', () => {
  const real = () =>
    db.update((s) => ({
      ...s,
      people: [
        { id: 'u1', name: 'Neha', initials: 'NE', avatarTone: 'blue' },
        { id: 'u2', name: 'Omkar', initials: 'OM', avatarTone: 'sand' },
      ],
      groups: [
        { id: 'g1', name: 'Office', memberIds: ['me', 'u1', 'u2'], createdAt: '2026-09-01' },
        { id: 'g2', name: 'Gym', memberIds: ['me', 'u1'], createdAt: '2026-08-01' },
      ],
      groupExpenses: [],
    }));

  it('starts every member with the same percentage and one share', async () => {
    real();
    open(<AddSplitScreen />);
    fireEvent.changeText(await screen.findByLabelText('Total amount'), '100');
    for (const method of ['Percent', 'Shares']) {
      await press(screen.getByText(method));
      expect(screen.getByText('₹100 of ₹100 assigned ✓')).toBeTruthy();
    }
    await press(screen.getByText('Percent'));
    expect(screen.getByLabelText('Percent for Neha').props.value).toBe('33');
    fireEvent.changeText(screen.getByLabelText('Percent for Neha'), '50');
    expect(screen.getByText('₹117 of ₹100 assigned')).toBeTruthy();
  });

  it('takes paise in the total and in exact amounts', async () => {
    real();
    open(<AddSplitScreen />);
    fireEvent.changeText(await screen.findByLabelText('Total amount'), '99.99');
    await press(screen.getByText('Exact'));
    fireEvent.changeText(screen.getByLabelText('Amount for You'), '50.49');
    fireEvent.changeText(screen.getByLabelText('Amount for Neha'), '49.50');
    expect(screen.getByText('₹99.99 of ₹99.99 assigned ✓')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save split' }));
    await waitFor(() => expect(db.get().groupExpenses).toHaveLength(1));
    expect(db.get().groupExpenses[0]).toMatchObject({
      amount: 99.99,
      shares: { me: 50.49, u1: 49.5, u2: 0 },
    });
  });

  it('changes the group at the first tap, and drops a payer who isn’t in it', async () => {
    real();
    open(<AddSplitScreen />);
    await screen.findByLabelText('Group, Office');
    await press(screen.getByLabelText('Paid by, You'));
    await press(screen.getByLabelText('Paid by, Neha'));
    expect(screen.getByLabelText('Paid by, Omkar')).toBeTruthy();
    await press(screen.getByLabelText('Group, Office'));
    expect(screen.getByLabelText('Group, Gym')).toBeTruthy();
    expect(screen.getByLabelText('Paid by, You')).toBeTruthy();
  });

  it('says that a group is needed first', async () => {
    db.update((s) => ({ ...s, groups: [], groupExpenses: [] }));
    open(<AddSplitScreen />);
    await press(await screen.findByRole('button', { name: 'New group' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/splits/new');
  });
});

describe('Group', () => {
  it('shows who had which share, and lets the one who paid delete it', async () => {
    const hdfc = balance('hdfc');
    await splitsRepo.addExpense({
      groupId: 'goa',
      title: 'Parasailing',
      amount: 4000,
      paidBy: 'me',
      method: 'equal',
      shares: { me: 1000, aman: 1000, rahul: 1000, karan: 1000 },
      accountId: 'hdfc',
    });
    expect(balance('hdfc')).toBe(hdfc - 4000);
    open(<GroupDetailScreen />, { groupId: 'goa' });

    // Aman paid for the scooter, so it isn't yours to delete
    await press(await screen.findByLabelText('Scooter rental, Aman paid ₹2,400'));
    expect(screen.getByText('Aman paid for this, so only Aman can delete it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete expense' })).toBeNull();
    await press(screen.getByLabelText('Close'));

    await press(screen.getByLabelText('Parasailing, You paid ₹4,000'));
    await press(screen.getByRole('button', { name: 'Delete expense' }));
    mockConfig.failNext = true;
    await press(screen.getByRole('button', { name: 'Delete for everyone' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Delete for everyone' }));
    await waitFor(() => expect(toast()?.message).toBe('Parasailing deleted for everyone'));
    expect(balance('hdfc')).toBe(hdfc);
    expect(db.get().groupExpenses.some((e) => e.title === 'Parasailing')).toBe(false);
  });

  it('names its creator, who can add people', async () => {
    db.update((s) => ({
      ...s,
      groups: s.groups.map((g) => (g.id === 'goa' ? { ...g, memberIds: ['me', 'aman'] } : g)),
    }));
    const goa = open(<GroupDetailScreen />, { groupId: 'goa' });
    await press(await screen.findByText('Members'));
    expect(screen.getAllByText('Group creator')).toHaveLength(1);
    await press(screen.getByRole('button', { name: 'Add a member' }));
    fireEvent.changeText(screen.getByLabelText('Email'), 'nobody@example.com');
    await press(screen.getByRole('button', { name: 'Add to group' }));
    expect(await screen.findByText('nobody@example.com doesn’t have a DHAN account yet.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Email'), 'karan@example.com');
    await press(screen.getByRole('button', { name: 'Add to group' }));
    await waitFor(() => expect(screen.getByText('Karan')).toBeTruthy());
    goa.unmount();

    // Karan made this one
    open(<GroupDetailScreen />, { groupId: 'flat' });
    await press(await screen.findByText('Members'));
    expect(screen.getAllByText('Group creator')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Add a member' })).toBeNull();
  });

  it('is settled once everything is paid', async () => {
    for (const [id, v] of Object.entries(overall().byPerson))
      await splitsRepo.settle({
        withId: id,
        amount: Math.abs(v),
        method: 'upi',
        direction: v < 0 ? 'pay' : 'receive',
      });
    open(<GroupDetailScreen />, { groupId: 'flat' });
    expect(await screen.findByText('You’re all settled up in this group.')).toBeTruthy();
    expect(screen.queryByText('Settle')).toBeNull();
  });
});

describe('Splits', () => {
  it('shows the newest expense of a group, not the largest', async () => {
    db.update((s) => ({
      ...s,
      groupExpenses: s.groupExpenses.map((e) =>
        e.id === 'ge-dinner' ? { ...e, date: '2026-09-29' } : e,
      ),
    }));
    open(<SplitsScreen />);
    expect(await screen.findByText('Seafood dinner')).toBeTruthy();
    expect(screen.queryByText('Beach villa · 2 nights')).toBeNull();
  });
});

describe('Settle up', () => {
  it('records part of it, to the paisa, and says when it couldn’t', async () => {
    open(<SettleUpSheet />, { personId: 'karan' });
    await press(await screen.findByText('Pay part of it'));
    fireEvent.changeText(screen.getByLabelText('Amount'), '₹1,00,000');
    expect(screen.getByRole('button', { name: 'Record ₹1,000 payment' })).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Amount'), '₹250.75');
    mockConfig.failNext = true;
    await press(screen.getByRole('button', { name: 'Record ₹250.75 payment' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(db.get().settlements).toHaveLength(0);
    await press(screen.getByRole('button', { name: 'Record ₹250.75 payment' }));
    await waitFor(() => expect(db.get().settlements).toHaveLength(1));
    expect(overall().byPerson.karan).toBe(-749.25);
  });
});
