// A business in the app, screen by screen: adding, changing and putting away its entries, books,
// categories and accounts. The numbers behind them are covered by entries.logic.test.ts.
import type { ReactElement } from 'react';
import { Platform, TextInput, View } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { Screen } from '@/components';
import { createQueryClient } from '@/data/queries';
import {
  accountsRepo,
  booksRepo,
  budgetRepo,
  recurringRepo,
  resetMockData,
  transactionsRepo,
} from '@/data/repositories';
import { AccountDetailScreen } from '@/features/accounts/AccountDetail';
import { AccountsScreen } from '@/features/accounts/Accounts';
import { EditAccountScreen } from '@/features/accounts/EditAccount';
import { BudgetScreen } from '@/features/budget/Budget';
import { EditBudgetSheet } from '@/features/budget/EditBudget';
import { AddExpenseScreen, AddIncomeScreen } from '@/features/entry/Entry';
import { TransferScreen } from '@/features/entry/Transfer';
import { HomeScreen } from '@/features/home/Home';
import { BooksScreen } from '@/features/profile/Books';
import { CategoriesScreen } from '@/features/profile/Categories';
import { RecurringScreen } from '@/features/recurring/Recurring';
import { ReportsScreen } from '@/features/reports/Reports';
import { ActivityScreen } from '@/features/transactions/Activity';
import { TransactionDetailScreen } from '@/features/transactions/Detail';
import { EditTransactionScreen } from '@/features/transactions/Edit';
import { FiltersSheet } from '@/features/transactions/Filters';
import { db } from '@/mock/db';
import { useEntryDraftStore } from '@/store/drafts';
import { useFiltersStore } from '@/store/filters';
import { defaultPrefs, usePrefsStore } from '@/store/prefs';
import { useToastStore } from '@/store/ui';
import { ThemeProvider } from '@/theme';
import { PERSONAL_BOOK_ID, bookOf } from '@/utils/categories';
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
const type = (keys: string) => {
  for (const k of keys) fireEvent.press(screen.getByLabelText(k === '.' ? 'Decimal point' : k));
};
const show = (activeBookId: string) => usePrefsStore.setState({ activeBookId });
const toast = () => useToastStore.getState().current;
const last = () => db.get().transactions[0]!;
const balance = (id: string) => db.get().accounts.find((a) => a.id === id)!.balance;

/** A business with its cash account, and a way to its categories by name. */
async function shop(name = 'Sharma Traders') {
  const book = await booksRepo.create(name);
  const till = db.get().accounts.find((a) => a.bookId === book.id)!;
  const category = (short: string) =>
    db.get().categories.find((c) => bookOf(c) === book.id && c.short === short && !c.removed)!;
  return { book, till, category };
}

beforeEach(() => {
  resetMockData();
  useEntryDraftStore.getState().reset();
  useFiltersStore.getState().reset();
  useToastStore.setState({ current: null });
  usePrefsStore.setState({ ...defaultPrefs, hydrated: true });
  jest.clearAllMocks();
});

describe('Add', () => {
  it('puts an expense in the business on show, on the day and in the category chosen', async () => {
    const { book, till, category } = await shop();
    show(book.id);
    open(<AddExpenseScreen />);
    expect(await screen.findByText('Sharma Traders')).toBeTruthy();
    expect(screen.getByText('Sharma Traders Cash')).toBeTruthy();
    expect(screen.queryByText('Food')).toBeNull();

    type('1500.5');
    fireEvent.press(screen.getByText('Rent'));
    fireEvent.press(screen.getByLabelText('Today'));
    fireEvent.press(screen.getByLabelText('Previous month'));
    await press(screen.getByLabelText('15 Aug 2026'));
    expect(screen.getByText('Sat 15 Aug')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save ₹1,500.5 · Rent' }));

    await waitFor(() => expect(last().amount).toBe(1500.5));
    expect(last()).toMatchObject({
      type: 'expense',
      accountId: till.id,
      categoryId: category('Rent').id,
      date: '2026-08-15',
    });
    // Not in this month's list, so the message says where it went
    expect(toast()?.message).toBe('Expense saved · Rent ₹1,500.50 · Sat 15 Aug');
  });

  it('can’t be given a day that hasn’t come yet', async () => {
    open(<AddExpenseScreen />);
    await press(await screen.findByLabelText('Today'));
    expect(screen.queryByLabelText('Next month')).toBeNull();
    fireEvent.press(screen.getByLabelText('Previous month'));
    fireEvent.press(screen.getByLabelText('Next month'));
    await press(screen.getByLabelText('29 Sep 2026'));
    expect(screen.getByText('Yesterday')).toBeTruthy();
  });

  it('goes to another book by choosing its account, with that book’s categories', async () => {
    const { till, category } = await shop();
    open(<AddIncomeScreen />);
    await press(await screen.findByLabelText('Personal'));
    await press(screen.getByLabelText(/^Sharma Traders Cash, Sharma Traders/));
    expect(screen.getByText('To Sharma Traders Cash')).toBeTruthy();
    expect(screen.queryByText('Salary')).toBeNull();

    type('900');
    fireEvent.press(screen.getByText('Sales'));
    await press(screen.getByRole('button', { name: 'Add ₹900 · Sales' }));
    await waitFor(() => expect(last().amount).toBe(900));
    expect(last()).toMatchObject({ type: 'income', accountId: till.id, categoryId: category('Sales').id });
    expect(toast()?.message).toContain('in Sharma Traders');
  });

  it('makes a new category on the way and uses it', async () => {
    const { book } = await shop();
    show(book.id);
    open(<AddExpenseScreen />);
    await screen.findByText('Sharma Traders');
    type('60');
    fireEvent.press(screen.getByText('+ New'));
    expect(screen.getByText('New expense category')).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Packing material'), 'Tea for staff');
    await press(screen.getByRole('button', { name: 'Add category' }));
    await press(await screen.findByRole('button', { name: 'Save ₹60 · Tea for staff' }));

    await waitFor(() => expect(last().title).toBe('Tea for staff'));
    const made = db.get().categories.find((c) => c.id === last().categoryId)!;
    expect([made.name, made.bookId]).toEqual(['Tea for staff', book.id]);
  });

  it('never records a sale in another book because this one has no account left', async () => {
    const { book, till } = await shop();
    await accountsRepo.archive(till.id);
    show(book.id);
    const before = db.get().transactions.length;
    open(<AddExpenseScreen />);
    expect(await screen.findByText('Add account')).toBeTruthy();
    type('50');
    await press(screen.getByRole('button', { name: /^Save ₹50/ }));
    expect(screen.getByText('Add an account to Sharma Traders first.')).toBeTruthy();
    expect(db.get().transactions).toHaveLength(before);
  });

  it('takes money out of the business with a transfer', async () => {
    const { till } = await shop();
    open(<TransferScreen />);
    await press(await screen.findByLabelText(/^FROM: HDFC Bank/));
    await press(screen.getByLabelText(/^Sharma Traders Cash, Sharma Traders/));
    fireEvent.changeText(screen.getByLabelText('Amount to move'), '1,200.50');
    await press(screen.getByRole('button', { name: 'Move ₹1,200.50' }));
    await waitFor(() => expect(last().type).toBe('transfer'));
    expect(last()).toMatchObject({ amount: 1200.5, accountId: till.id });
    expect(balance(till.id)).toBe(-1200.5);
  });
});

describe('Edit an entry', () => {
  it('offers a business entry its own book’s categories and keeps the paise', async () => {
    const { till, category } = await shop();
    const t = await transactionsRepo.addExpense({
      amount: 99.5,
      categoryId: category('Stock').id,
      accountId: till.id,
    });
    open(<EditTransactionScreen />, { id: t.id });
    expect((await screen.findByLabelText('Amount')).props.value).toBe('99.5');
    expect(screen.queryByText('Food')).toBeNull();
    fireEvent.press(screen.getByText('Staff'));
    await press(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(last().title).toBe('Staff'));
    expect(last()).toMatchObject({ id: t.id, amount: 99.5, categoryId: category('Staff').id });
  });

  it('turns an expense into income and asks for a category that fits', async () => {
    const { till, category } = await shop();
    const t = await transactionsRepo.addExpense({
      amount: 400,
      categoryId: category('Rent').id,
      accountId: till.id,
      title: 'Deposit back',
    });
    open(<EditTransactionScreen />, { id: t.id });
    fireEvent.press(await screen.findByText('Income'));
    expect(screen.getByText('Edit income')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Choose a category.')).toBeTruthy();
    fireEvent.press(screen.getByText('Services'));
    await press(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(last().type).toBe('income'));
    // A title the user wrote stays theirs
    expect(last()).toMatchObject({ title: 'Deposit back', categoryId: category('Services').id });
    expect(balance(till.id)).toBe(400);
  });

  it('moves an entry saved in the wrong book, keeping a category of the same name', async () => {
    const first = await shop('Shop one');
    const second = await shop('Shop two');
    const t = await transactionsRepo.addExpense({
      amount: 700,
      categoryId: first.category('Rent').id,
      accountId: first.till.id,
    });
    open(<EditTransactionScreen />, { id: t.id });
    await press(await screen.findByLabelText('Book, Shop one'));
    await press(screen.getByLabelText(/^Shop two Cash, Shop two/));
    expect(screen.getByLabelText('Book, Shop two')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(last().accountId).toBe(second.till.id));
    expect(last().categoryId).toBe(second.category('Rent').id);
    expect([balance(first.till.id), balance(second.till.id)]).toEqual([0, -700]);
  });

  it('changes the day and the accounts of a transfer', async () => {
    const t = await transactionsRepo.addTransfer({ amount: 500, fromId: 'hdfc', toId: 'cash' });
    open(<EditTransactionScreen />, { id: t.id });
    await press(await screen.findByLabelText(/^From, HDFC Bank/));
    await press(screen.getByLabelText(/^SBI Savings/));
    await press(screen.getByLabelText(/^Date, Wed 30 Sep/));
    await press(screen.getByLabelText('3 Sep 2026'));
    await press(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(last().accountId).toBe('sbi'));
    expect(last()).toMatchObject({ date: '2026-09-03', title: 'SBI Savings → Cash', amount: 500 });
  });

  it('is reached from the details of a transfer too', async () => {
    const t = await transactionsRepo.addTransfer({ amount: 500, fromId: 'hdfc', toId: 'cash' });
    open(<TransactionDetailScreen />, { id: t.id });
    expect((await screen.findAllByText('HDFC Bank → Cash')).length).toBeGreaterThan(0);
    fireEvent.press(screen.getByLabelText('Edit transaction'));
    expect(mockRouter.push).toHaveBeenCalledWith(`/transactions/${t.id}/edit`);
  });
});

describe('Books', () => {
  it('creates a book, shows it, and renames it', async () => {
    open(<BooksScreen />);
    fireEvent.changeText(await screen.findByPlaceholderText('Sharma Traders'), 'Cafe');
    await press(screen.getByRole('button', { name: 'Create book' }));
    const made = db.get().books.find((b) => b.name === 'Cafe')!;
    await waitFor(() => expect(usePrefsStore.getState().activeBookId).toBe(made.id));

    await press(await screen.findByLabelText('Edit Cafe'));
    fireEvent.changeText(screen.getByDisplayValue('Cafe'), 'Cafe Chai');
    await press(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Cafe Chai')).toBeTruthy();
    expect(db.get().accounts.some((a) => a.name === 'Cafe Chai Cash')).toBe(true);
  });

  it('says why a name can’t be used', async () => {
    await shop('Cafe');
    const { book } = await shop('Shop');
    open(<BooksScreen />);
    await press(await screen.findByLabelText('Edit Shop'));
    fireEvent.changeText(screen.getByDisplayValue('Shop'), 'cafe');
    await press(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText("A book named 'cafe' already exists.")).toBeTruthy();
    expect(db.get().books.find((b) => b.id === book.id)?.name).toBe('Shop');
  });

  it('closes a book after asking, and opens it again with its entries', async () => {
    const { book, till, category } = await shop();
    await transactionsRepo.addIncome({ amount: 800, categoryId: category('Sales').id, accountId: till.id });
    show(book.id);
    open(<BooksScreen />);
    await press(await screen.findByLabelText('Edit Sharma Traders'));
    await press(screen.getByRole('button', { name: 'Close this book' }));
    expect(screen.getByText('Close Sharma Traders?')).toBeTruthy();
    expect(screen.getByText(/Nothing is deleted.*It still holds ₹800/)).toBeTruthy();
    expect(db.get().books.find((b) => b.id === book.id)?.closed).toBeFalsy();

    await press(screen.getByRole('button', { name: 'Close book' }));
    expect(await screen.findByText('Closed books')).toBeTruthy();
    expect(toast()?.message).toBe('Sharma Traders closed');
    await press(screen.getByRole('button', { name: 'Open again' }));
    await waitFor(() => expect(screen.queryByText('Closed books')).toBeNull());
    expect(balance(till.id)).toBe(800);
  });

  it('undoes closing from the message', async () => {
    const { book } = await shop();
    open(<BooksScreen />);
    await press(await screen.findByLabelText('Edit Sharma Traders'));
    await press(screen.getByRole('button', { name: 'Close this book' }));
    await press(screen.getByRole('button', { name: 'Close book' }));
    await act(async () => toast()?.onAction?.());
    await waitFor(() => expect(db.get().books.find((b) => b.id === book.id)?.closed).toBeFalsy());
  });

  it('falls back to Personal when the book on show is closed', async () => {
    const { book } = await shop();
    show(book.id);
    await booksRepo.setClosed(book.id, true);
    open(<HomeScreen />);
    expect(await screen.findByText('Total balance · 5 accounts')).toBeTruthy();
    expect(screen.getByText('Net flow')).toBeTruthy();
  });

  it('clears filters on one book’s accounts and categories when another is shown', async () => {
    await shop();
    useFiltersStore.getState().set({ accountIds: ['hdfc'], categoryIds: ['food'], range: 'All time' });
    open(<BooksScreen />);
    await press(await screen.findByLabelText('Sharma Traders, Business'));
    expect(useFiltersStore.getState().filters).toMatchObject({
      accountIds: [],
      categoryIds: [],
      range: 'All time',
    });
  });
});

describe('Categories', () => {
  it('lists one book at a time', async () => {
    await shop();
    open(<CategoriesScreen />);
    expect(await screen.findByText('Food')).toBeTruthy();
    expect(screen.queryByText('Stock purchase')).toBeNull();
    fireEvent.press(screen.getByText('Sharma Traders'));
    expect(screen.getByText('Stock purchase')).toBeTruthy();
    expect(screen.queryByText('Food')).toBeNull();
  });

  it('renames one everywhere, removes it and brings it back', async () => {
    const { book, till, category } = await shop();
    const stock = category('Stock');
    await transactionsRepo.addExpense({ amount: 300, categoryId: stock.id, accountId: till.id });
    show(book.id);
    open(<CategoriesScreen />);
    await press(await screen.findByText('Stock purchase'));
    fireEvent.changeText(screen.getByDisplayValue('Stock purchase'), 'Raw material');
    fireEvent.press(screen.getByLabelText('Receipt'));
    await press(screen.getByRole('button', { name: 'Save category' }));
    await waitFor(() => expect(last().title).toBe('Raw material'));
    expect(db.get().categories.find((c) => c.id === stock.id)?.icon).toBe('receipt');

    await press(await screen.findByText('Raw material'));
    await press(screen.getByRole('button', { name: 'Remove category' }));
    expect(await screen.findByText('Removed')).toBeTruthy();
    expect(toast()?.message).toBe('Raw material removed');
    // Its entries still have it
    expect(last().categoryId).toBe(stock.id);
    await press(screen.getByRole('button', { name: 'Bring back' }));
    await waitFor(() => expect(screen.queryByText('Removed')).toBeNull());
  });

  it('adds one to the book and type on show', async () => {
    const { book } = await shop();
    show(book.id);
    open(<CategoriesScreen />);
    fireEvent.press(await screen.findByText('Income'));
    await press(screen.getByLabelText('Add category'));
    fireEvent.changeText(screen.getByPlaceholderText('Rent received'), 'Commission');
    await press(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByText('Commission')).toBeTruthy();
    expect(db.get().categories.find((c) => c.name === 'Commission')).toMatchObject({
      kind: 'income',
      bookId: book.id,
    });
  });
});

describe('Accounts', () => {
  it('keeps an overspent balance below zero when only the name changes', async () => {
    const { till, category } = await shop();
    await transactionsRepo.addExpense({
      amount: 250.75,
      categoryId: category('Rent').id,
      accountId: till.id,
    });
    open(<EditAccountScreen />, { id: till.id });
    fireEvent.changeText(await screen.findByDisplayValue('Sharma Traders Cash'), 'Shop till');
    expect(screen.getByDisplayValue('−₹250.75')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save account' }));
    await waitFor(() => expect(toast()?.message).toBe('Account updated'));
    expect(db.get().accounts.find((a) => a.id === till.id)).toMatchObject({
      name: 'Shop till',
      balance: -250.75,
    });
  });

  it('saves what a card owes, its limit and its bill day', async () => {
    const card = db.get().accounts.find((a) => a.type === 'credit')!;
    open(<EditAccountScreen />, { id: card.id });
    const owed = await screen.findByLabelText('Amount you owe');
    fireEvent.changeText(owed, '12,340.50');
    fireEvent.changeText(screen.getByLabelText('Credit limit (optional)'), '75000');
    fireEvent.changeText(screen.getByLabelText('Bill due day (optional)'), '45');
    await press(screen.getByRole('button', { name: 'Save account' }));
    expect(screen.getByText('Use a day from 1 to 31.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Bill due day (optional)'), '5');
    await press(screen.getByRole('button', { name: 'Save account' }));
    await waitFor(() => expect(balance(card.id)).toBe(-12340.5));
    expect(db.get().accounts.find((a) => a.id === card.id)).toMatchObject({
      creditLimit: 75000,
      dueDay: 5,
      dueDate: '2026-10-05',
    });
  });

  it('moves an account to a business with everything in it', async () => {
    const { book } = await shop();
    open(<EditAccountScreen />, { id: 'paytm' });
    fireEvent.press(await screen.findByText('Sharma Traders'));
    expect(screen.getByText('Every entry in this account moves to Sharma Traders with it.')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save account' }));
    await waitFor(() => expect(db.get().accounts.find((a) => a.id === 'paytm')?.bookId).toBe(book.id));
  });

  it('brings an archived account back, but leaves a closed book’s accounts to the book', async () => {
    const { book } = await shop();
    await booksRepo.setClosed(book.id, true);
    await accountsRepo.archive('cash');
    const list = open(<AccountsScreen />);
    await press(await screen.findByText(/archived/i));
    expect(screen.queryByText('Sharma Traders Cash')).toBeNull();
    fireEvent.press(screen.getByLabelText(/^Cash, Archived/));
    expect(mockRouter.push).toHaveBeenCalledWith('/accounts/cash');
    list.unmount();

    open(<AccountDetailScreen />, { id: 'cash' });
    await press(await screen.findByRole('button', { name: 'Bring back' }));
    expect(await screen.findByRole('button', { name: 'Archive' })).toBeTruthy();
    expect(db.get().accounts.find((a) => a.id === 'cash')?.archived).toBe(false);
  });
});

describe('Lists, reports and budgets', () => {
  it('adds up the range on show in Activity', async () => {
    const { book, till, category } = await shop();
    const at = { categoryId: category('Rent').id, accountId: till.id };
    await transactionsRepo.addExpense({ ...at, amount: 100 });
    await transactionsRepo.addExpense({ ...at, amount: 40, date: '2026-08-20' });
    await transactionsRepo.addExpense({ ...at, amount: 7, date: '2025-02-01' });
    show(book.id);
    open(<ActivityScreen />);
    expect(await screen.findByText('Spent ₹100 · Earned ₹0')).toBeTruthy();
    act(() => useFiltersStore.getState().set({ range: 'All time' }));
    expect(screen.getByText('Spent ₹147 · Earned ₹0')).toBeTruthy();
    expect(screen.getByText('Sat 1 Feb 2025')).toBeTruthy();
  });

  it('offers filters for the categories the book’s entries have', async () => {
    const { book, till, category } = await shop();
    await transactionsRepo.addExpense({ amount: 10, categoryId: category('Rent').id, accountId: till.id });
    show(book.id);
    open(<FiltersSheet />);
    expect(await screen.findByText('Rent')).toBeTruthy();
    expect(screen.queryByText('Food')).toBeNull();
    expect(screen.queryByText('Staff')).toBeNull();
  });

  it('compares a business by its own categories', async () => {
    const { book, till, category } = await shop();
    const stock = { categoryId: category('Stock').id, accountId: till.id };
    await transactionsRepo.addExpense({ ...stock, amount: 200, date: '2026-08-10' });
    await transactionsRepo.addExpense({ ...stock, amount: 300 });
    await transactionsRepo.addExpense({ amount: 90, categoryId: category('Rent').id, accountId: till.id });
    show(book.id);
    open(<ReportsScreen />);
    expect(await screen.findByLabelText('Stock, up 50 percent from ₹200')).toBeTruthy();
    expect(screen.getByLabelText('Rent, ₹90, nothing in August')).toBeTruthy();
    expect(screen.queryByText('Transport')).toBeNull();
  });

  it('starts a new budget on the first category without one, and says when none is left', async () => {
    const first = open(<EditBudgetSheet />, { category: 'new' });
    expect(await screen.findByLabelText(/^Increase Health budget/)).toBeTruthy();
    first.unmount();

    for (const c of db.get().categories.filter((x) => x.kind === 'expense' && bookOf(x) === PERSONAL_BOOK_ID))
      await budgetRepo.setCategory('2026-09', {
        categoryId: c.id,
        limit: 500,
        rollover: false,
        warnAtPercent: 90,
      });
    open(<EditBudgetSheet />, { category: 'new' });
    expect(await screen.findByText(/^Every Personal category has a budget/)).toBeTruthy();
  });

  it('suggests a budget from the categories the money went to', async () => {
    db.update((s) => ({ ...s, budgets: [] }));
    open(<BudgetScreen />);
    expect(await screen.findByText(/Split across Bills, Food, Transport and Shopping\.$/)).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Use ₹22,000' }));
    await waitFor(() => expect(db.get().budgets).toHaveLength(1));
    expect(db.get().budgets[0]!.categories.reduce((s, c) => s + c.limit, 0)).toBe(22000);
  });
});

describe('Repeat', () => {
  it('repeats an entry every month from the next one, and Undo removes both', async () => {
    const { book, till, category } = await shop();
    show(book.id);
    const before = db.get().recurring.length;
    open(<AddExpenseScreen />);
    await screen.findByText('Sharma Traders');
    type('9000');
    fireEvent.press(screen.getByText('Rent'));
    fireEvent.press(screen.getByLabelText('+ Repeat'));
    await press(screen.getByRole('button', { name: 'Save ₹9,000 · Rent' }));
    await waitFor(() => expect(toast()?.message).toBe('Expense saved · Rent ₹9,000 · repeats on 30 Oct'));
    expect(db.get().recurring.at(-1)).toMatchObject({
      name: 'Rent',
      amount: 9000,
      accountId: till.id,
      categoryId: category('Rent').id,
      nextDate: '2026-10-30',
      auto: true,
    });
    const id = last().id;
    await act(async () => toast()?.onAction?.());
    await waitFor(() => expect(db.get().transactions.some((t) => t.id === id)).toBe(false));
    expect(db.get().recurring).toHaveLength(before);
  });

  it('can be changed and stopped later', async () => {
    const { till } = await shop();
    const id = await recurringRepo.create({
      name: 'Godown rent',
      kind: 'bill',
      amount: 5000,
      accountId: till.id,
      nextDate: '2026-12-05',
      auto: true,
    });
    open(<RecurringScreen />);
    await press(await screen.findByLabelText(/^Godown rent, ₹5,000/));
    fireEvent.changeText(screen.getByLabelText('Amount each month'), '5500.50');
    fireEvent.changeText(screen.getByLabelText('Day of the month'), '20');
    await press(screen.getByRole('button', { name: 'Save changes' }));
    const item = () => db.get().recurring.find((r) => r.id === id);
    // Still December: the new day must not bring an entry forward
    await waitFor(() => expect(item()).toMatchObject({ amount: 5500.5, nextDate: '2026-12-20' }));
    await press(await screen.findByLabelText(/^Godown rent/));
    await press(await screen.findByRole('button', { name: 'Stop repeating' }));
    await waitFor(() => expect(item()).toBeUndefined());
  });
});

describe('Report periods', () => {
  it('changes the figures with the tab', async () => {
    const { book, till, category } = await shop();
    const add = (amount: number, date: string) =>
      transactionsRepo.addExpense({ amount, date, categoryId: category('Rent').id, accountId: till.id });
    await add(100, '2026-09-10');
    await add(200, '2026-07-10');
    await add(400, '2026-04-10');
    show(book.id);
    open(<ReportsScreen />);
    expect(screen.getByText('September 2026')).toBeTruthy();
    // The period is there at once, the figures when they have loaded
    expect((await screen.findAllByText('₹100')).length).toBeGreaterThan(0);
    await press(screen.getByText('Quarter'));
    expect(screen.getByText('July – September 2026')).toBeTruthy();
    expect(screen.getByLabelText('Rent, down 25 percent from ₹400')).toBeTruthy();
    await press(screen.getByText('Year'));
    expect(screen.getByText('April 2026 – March 2027')).toBeTruthy();
    expect(screen.getAllByText('₹700').length).toBeGreaterThan(0);
  });
});

describe('Screen', () => {
  it('lays out in a browser, which cannot say which field is being typed in', async () => {
    const state = TextInput.State as { currentlyFocusedInput?: unknown };
    const original = state.currentlyFocusedInput;
    const os = Platform.OS;
    delete state.currentlyFocusedInput;
    Platform.OS = 'web';
    try {
      open(
        <Screen keyboard testID="body">
          <View />
        </Screen>,
      );
      const layout = { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } };
      expect(() => fireEvent(screen.getByTestId('body'), 'layout', layout)).not.toThrow();
    } finally {
      state.currentlyFocusedInput = original;
      Platform.OS = os;
    }
  });
});
