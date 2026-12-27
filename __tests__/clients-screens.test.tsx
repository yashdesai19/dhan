// Clients in the app, screen by screen: adding them, billing them, and getting paid. The numbers
// behind them are covered by clients.logic.test.ts.
import type { ReactElement } from 'react';
import { Share } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createQueryClient } from '@/data/queries';
import { booksRepo, clientsRepo, readRepo, resetMockData, transactionsRepo } from '@/data/repositories';
import { BillScreen } from '@/features/clients/Bill';
import { ClientDetailScreen } from '@/features/clients/ClientDetail';
import { ClientsScreen } from '@/features/clients/Clients';
import { AddIncomeScreen } from '@/features/entry/Entry';
import { HomeScreen } from '@/features/home/Home';
import { MoreScreen } from '@/features/profile/More';
import { TransactionDetailScreen } from '@/features/transactions/Detail';
import { EditTransactionScreen } from '@/features/transactions/Edit';
import { db } from '@/mock/db';
import { useEntryDraftStore } from '@/store/drafts';
import { defaultPrefs, usePrefsStore } from '@/store/prefs';
import { useToastStore } from '@/store/ui';
import { ThemeProvider } from '@/theme';
import { ALL_BOOKS_ID } from '@/utils/books';
import { PERSONAL_BOOK_ID } from '@/utils/categories';
import { clientStatus } from '@/utils/clients';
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
const pending = async (id: string) =>
  clientStatus((await readRepo.clients()).find((c) => c.id === id)!).pending;

/** A business with a client who was billed ₹50,000 and ₹20,000.50, and has paid ₹60,000. */
async function studio() {
  const book = await booksRepo.create('Studio');
  const till = db.get().accounts.find((a) => a.bookId === book.id)!;
  const services = db.get().categories.find((c) => c.bookId === book.id && c.short === 'Services')!;
  const acme = await clientsRepo.create({ name: 'Acme', bookId: book.id });
  const site = await clientsRepo.addBill(acme.id, { title: 'Website', amount: 50000, date: '2026-08-01' });
  const app = await clientsRepo.addBill(acme.id, { title: 'App', amount: 20000.5, date: '2026-09-05' });
  const paid = await transactionsRepo.addIncome({
    amount: 60000,
    accountId: till.id,
    categoryId: services.id,
    clientId: acme.id,
    title: 'Acme',
    date: '2026-09-10',
  });
  return { book, till, acme, site, app, paid };
}

beforeEach(() => {
  resetMockData();
  useEntryDraftStore.getState().reset();
  useToastStore.setState({ current: null });
  usePrefsStore.setState({ ...defaultPrefs, hydrated: true });
  jest.clearAllMocks();
});

describe('The list of clients', () => {
  it('starts empty and adds one in the book chosen', async () => {
    const book = await booksRepo.create('Studio');
    open(<ClientsScreen />);
    expect(await screen.findByText('No clients yet')).toBeTruthy();
    await press(screen.getByLabelText('New client'));
    fireEvent.changeText(screen.getByPlaceholderText('Sharma Traders'), ' Acme ');
    const chips = screen.getAllByText('Studio');
    fireEvent.press(chips[chips.length - 1]!);
    await press(screen.getByRole('button', { name: 'Add client' }));

    await waitFor(() => expect(db.get().clients).toHaveLength(1));
    expect(db.get().clients[0]).toMatchObject({ name: 'Acme', bookId: book.id });
    // Personal is on show, and the client went in the business
    expect(await screen.findByText('No clients in Personal')).toBeTruthy();
  });

  it('shows who has to pay, how much and since when', async () => {
    const { book, acme } = await studio();
    await clientsRepo.create({ name: 'Zen', bookId: book.id });
    show(book.id);
    open(<ClientsScreen />);
    expect(await screen.findByText('Pending from 1 client')).toBeTruthy();
    expect(screen.getByLabelText('Acme, ₹10,000.50 pending, Since 5 Sep')).toBeTruthy();
    expect(screen.getByLabelText('Zen, No bills yet')).toBeTruthy();
    fireEvent.press(screen.getByLabelText(/^Acme/));
    expect(mockRouter.push).toHaveBeenCalledWith(`/clients/${acme.id}`);
  });

  it('says which book each is in when all books are on show', async () => {
    await studio();
    await clientsRepo.create({ name: 'Ravi', bookId: PERSONAL_BOOK_ID });
    show(ALL_BOOKS_ID);
    open(<ClientsScreen />);
    expect(await screen.findByText('Since 5 Sep · Studio')).toBeTruthy();
    expect(screen.getByText('No bills yet · Personal')).toBeTruthy();
  });

  it('keeps a removed client apart, and brings it back with its bills', async () => {
    const { book, acme } = await studio();
    await clientsRepo.setRemoved(acme.id, true);
    show(book.id);
    open(<ClientsScreen />);
    expect(await screen.findByText('Removed')).toBeTruthy();
    expect(screen.queryByText(/Pending from/)).toBeNull();
    await press(screen.getByRole('button', { name: 'Bring back' }));
    expect(await screen.findByText('Pending from 1 client')).toBeTruthy();
    expect(screen.queryByText('Removed')).toBeNull();
  });
});

describe('A client', () => {
  it('shows what is pending with every bill and payment', async () => {
    const { acme, app, paid } = await studio();
    open(<ClientDetailScreen />, { id: acme.id });
    expect(await screen.findByLabelText('Billed, ₹70,000.50')).toBeTruthy();
    expect(screen.getByLabelText('Received, ₹60,000')).toBeTruthy();
    expect(screen.getByText('₹10,000.50')).toBeTruthy();
    expect(screen.getByText('Sat 1 Aug · Paid')).toBeTruthy();
    fireEvent.press(screen.getByText('Sat 5 Sep · ₹10,000.50 left'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/clients/[id]/bill',
      params: { id: acme.id, billId: app.id },
    });
    fireEvent.press(await screen.findByText('Received in Studio Cash'));
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/transactions/${paid.id}`);
    fireEvent.press(screen.getByRole('button', { name: 'Add payment' }));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/add/income',
      params: { clientId: acme.id },
    });
  });

  it('can be reminded of what is left', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const { acme } = await studio();
    open(<ClientDetailScreen />, { id: acme.id });
    fireEvent.press(await screen.findByRole('button', { name: 'Send a reminder' }));
    expect(share).toHaveBeenCalledWith({
      message: expect.stringContaining('₹10,000.50 is pending:\n• App, 5 Sep 2026: ₹10,000.50'),
    });
  });

  it('is renamed with its payments', async () => {
    const { acme, paid } = await studio();
    open(<ClientDetailScreen />, { id: acme.id });
    await press(await screen.findByLabelText('Edit client'));
    fireEvent.changeText(screen.getByDisplayValue('Acme'), 'Acme Ltd');
    await press(screen.getByRole('button', { name: 'Save client' }));
    expect(await screen.findByText('Acme Ltd')).toBeTruthy();
    expect(db.get().transactions.find((t) => t.id === paid.id)?.title).toBe('Acme Ltd');
  });

  it('is removed only after saying what is still pending, and can be put back', async () => {
    const { acme } = await studio();
    open(<ClientDetailScreen />, { id: acme.id });
    await press(await screen.findByLabelText('Edit client'));
    await press(screen.getByRole('button', { name: 'Remove client' }));
    expect(screen.getByText('Remove Acme?')).toBeTruthy();
    expect(screen.getByText(/^₹10,000.50 is still pending/)).toBeTruthy();
    expect(db.get().clients[0]?.removed).toBeFalsy();
    await press(screen.getByRole('button', { name: 'Remove client' }));
    await waitFor(() => expect(toast()?.message).toBe('Acme removed'));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(db.get().clients[0]?.removed).toBe(true);
    await act(async () => toast()?.onAction?.());
    await waitFor(() => expect(db.get().clients[0]?.removed).toBeFalsy());
  });

  it('says so when some of it came into a book that is closed', async () => {
    const { acme, book } = await studio();
    await booksRepo.setClosed(book.id, true);
    open(<ClientDetailScreen />, { id: acme.id });
    expect(await screen.findByText('₹60,000 more came into a book that is closed now.')).toBeTruthy();
  });
});

describe('A bill', () => {
  it('is added for a past day, without becoming income', async () => {
    const { acme } = await studio();
    const entries = db.get().transactions.length;
    open(<BillScreen />, { id: acme.id });
    expect(await screen.findByText('Bill Acme')).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Website design'), 'Hosting');
    fireEvent.changeText(screen.getByLabelText('Amount'), '1200.5');
    await press(screen.getByLabelText('Date, Today'));
    await press(screen.getByLabelText('20 Sep 2026'));
    await press(screen.getByRole('button', { name: 'Add bill' }));

    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(toast()?.message).toBe('Hosting ₹1,200.50 billed to Acme');
    expect(db.get().clients[0]?.bills[2]).toMatchObject({
      title: 'Hosting',
      amount: 1200.5,
      date: '2026-09-20',
    });
    expect(await pending(acme.id)).toBe(11201);
    expect(db.get().transactions).toHaveLength(entries);
  });

  it('is corrected', async () => {
    const { acme, app } = await studio();
    open(<BillScreen />, { id: acme.id, billId: app.id });
    expect((await screen.findByLabelText('Amount')).props.value).toBe('₹20,000.5');
    fireEvent.changeText(screen.getByLabelText('Amount'), '15000');
    await press(screen.getByRole('button', { name: 'Save bill' }));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(await pending(acme.id)).toBe(5000);
  });

  it('is deleted, goes back to the client, and can be undone', async () => {
    const { acme, app } = await studio();
    open(<BillScreen />, { id: acme.id, billId: app.id });
    await press(await screen.findByRole('button', { name: 'Delete bill' }));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(toast()?.message).toBe('App deleted');
    expect(await pending(acme.id)).toBe(-10000);
    await act(async () => toast()?.onAction?.());
    await waitFor(async () => expect(await pending(acme.id)).toBe(10000.5));
  });
});

describe('A payment', () => {
  it('started from the client goes in their book, and back to them', async () => {
    const { acme, till } = await studio();
    // Personal is on show, with an account of its own chosen before
    useEntryDraftStore.getState().patch({ accountId: 'hdfc', bookId: PERSONAL_BOOK_ID });
    open(<AddIncomeScreen />, { clientId: acme.id });
    expect(await screen.findByText('From Acme')).toBeTruthy();
    expect(await screen.findByText('To Studio Cash')).toBeTruthy();
    expect(screen.queryByText('+ Repeat')).toBeNull();
    await press(screen.getByLabelText('All ₹10,000.50'));
    expect(screen.queryByLabelText('All ₹10,000.50')).toBeNull();
    await press(screen.getByRole('button', { name: 'Add ₹10,000.5 · Acme' }));

    await waitFor(() => expect(last().amount).toBe(10000.5));
    expect(last()).toMatchObject({ title: 'Acme', clientId: acme.id, accountId: till.id });
    expect(await pending(acme.id)).toBe(0);
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(mockRouter.navigate).not.toHaveBeenCalled();
    expect(toast()?.message).toBe('Income added · Acme ₹10,000.50 in Studio');
  });

  it('left without saving doesn’t follow the user into the next entry', async () => {
    const { acme } = await studio();
    const first = open(<AddIncomeScreen />, { clientId: acme.id });
    expect(await screen.findByText('From Acme')).toBeTruthy();
    first.unmount();
    open(<AddIncomeScreen />);
    expect(await screen.findByText('+ Client')).toBeTruthy();
    expect(screen.queryByText('From Acme')).toBeNull();
  });

  it('can be marked from Add income, in any account, and undone with the client kept', async () => {
    const { acme } = await studio();
    open(<AddIncomeScreen />);
    // A client can pay into a personal account
    await press(await screen.findByText('+ Client'));
    await press(await screen.findByLabelText('Acme, ₹10,000.50 pending'));
    expect(screen.getByText('To HDFC Bank')).toBeTruthy();
    type('500');
    await press(screen.getByRole('button', { name: 'Add ₹500 · Acme' }));
    await waitFor(() => expect(last().amount).toBe(500));
    expect(last()).toMatchObject({ clientId: acme.id, accountId: 'hdfc', title: 'Acme' });
    expect(await pending(acme.id)).toBe(9500.5);
    await waitFor(() => expect(mockRouter.navigate).toHaveBeenCalledWith('/(tabs)'));
    expect(useEntryDraftStore.getState().draft.clientId).toBeUndefined();

    await act(async () => toast()?.onAction?.());
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/add/income'));
    expect(await pending(acme.id)).toBe(10000.5);
    expect(useEntryDraftStore.getState().draft).toMatchObject({ amount: '500', clientId: acme.id });
  });

  it('can be from a client added on the way', async () => {
    const book = await booksRepo.create('Studio');
    show(book.id);
    open(<AddIncomeScreen />);
    await press(await screen.findByText('+ Client'));
    fireEvent.changeText(screen.getByPlaceholderText('Sharma Traders'), 'Acme');
    await press(screen.getByRole('button', { name: 'Add client' }));
    expect(await screen.findByText('From Acme')).toBeTruthy();
    type('700');
    await press(screen.getByRole('button', { name: 'Add ₹700 · Acme' }));
    await waitFor(() => expect(last().amount).toBe(700));
    expect(last().clientId).toBe(db.get().clients[0]?.id);
    // Paid with no bill written yet
    expect(await pending(last().clientId!)).toBe(-700);
  });

  it('isn’t asked about where there are no clients', async () => {
    open(<AddIncomeScreen />);
    expect(await screen.findByText('+ Repeat')).toBeTruthy();
    expect(screen.queryByText('+ Client')).toBeNull();
  });
});

describe('A saved payment', () => {
  it('leads to its client', async () => {
    const { acme, paid } = await studio();
    open(<TransactionDetailScreen />, { id: paid.id });
    fireEvent.press(await screen.findByLabelText('Client, Acme'));
    expect(mockRouter.push).toHaveBeenCalledWith(`/clients/${acme.id}`);
  });

  it('can be given to another client, whose name it takes', async () => {
    const { acme, book, paid } = await studio();
    const zen = await clientsRepo.create({ name: 'Zen', bookId: book.id });
    open(<EditTransactionScreen />, { id: paid.id });
    await press(await screen.findByLabelText('Client, Acme'));
    await press(screen.getByLabelText('Zen'));
    // The client's name stays the title whatever the category
    fireEvent.press(screen.getByText('Sales'));
    await press(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(last().title).toBe('Zen'));
    expect(last().clientId).toBe(zen.id);
    expect([await pending(acme.id), await pending(zen.id)]).toEqual([70000.5, -60000]);
  });

  it('can turn out not to be from a client', async () => {
    const { acme, paid } = await studio();
    open(<EditTransactionScreen />, { id: paid.id });
    await press(await screen.findByLabelText('Client, Acme'));
    await press(screen.getByLabelText('Not from a client'));
    expect(screen.getByLabelText('Client, None')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(last().title).toBe('Services'));
    expect(last().clientId).toBeUndefined();
    expect(await pending(acme.id)).toBe(70000.5);
  });

  it('lets go of the client when it was an expense all along', async () => {
    const { acme, paid } = await studio();
    open(<EditTransactionScreen />, { id: paid.id });
    fireEvent.press(await screen.findByText('Expense'));
    expect(screen.queryByLabelText('Client, Acme')).toBeNull();
    fireEvent.press(screen.getByText('Travel'));
    await press(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(last().type).toBe('expense'));
    expect(last()).toMatchObject({ title: 'Travel' });
    expect(last().clientId).toBeUndefined();
    expect(await pending(acme.id)).toBe(70000.5);
  });
});

describe('What clients owe, elsewhere', () => {
  it('is on Home for a business, and asks for the first client when there is none', async () => {
    const empty = await booksRepo.create('Cafe');
    const { book } = await studio();
    show(book.id);
    const home = open(<HomeScreen />);
    fireEvent.press(await screen.findByLabelText('Clients owe you ₹10,001 from Acme'));
    expect(mockRouter.push).toHaveBeenCalledWith('/clients');
    home.unmount();
    show(empty.id);
    open(<HomeScreen />);
    expect(await screen.findByLabelText('Clients owe you ₹0 Add who you work for')).toBeTruthy();
  });

  it('leaves Home as it was for someone without clients', async () => {
    open(<HomeScreen />);
    expect(await screen.findByLabelText(/^You owe/)).toBeTruthy();
    expect(screen.queryByText('Clients owe you')).toBeNull();
  });

  it('is in More, for every book', async () => {
    await studio();
    open(<MoreScreen />);
    fireEvent.press(await screen.findByText('Clients'));
    expect(mockRouter.push).toHaveBeenCalledWith('/clients');
    expect(await screen.findByText('₹10,001')).toBeTruthy();
  });
});
