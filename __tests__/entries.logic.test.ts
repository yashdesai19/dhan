// Adding and changing entries, books, categories and accounts. Also runs without React Native.
import {
  accountsRepo,
  booksRepo,
  categoriesRepo,
  readRepo,
  resetMockData,
  transactionsRepo,
} from '@/data/repositories';
import { mockConfig } from '@/mock/config';
import { db } from '@/mock/db';
import * as seed from '@/mock/seed';
import { TODAY } from '@/mock/clock';
import type { Account, Category, Transaction } from '@/types/domain';
import { suggestBudget, topByAverage } from '@/utils/budget';
import { PERSONAL_BOOK_ID, categoriesOf } from '@/utils/categories';
import { dateLabel, dayHeading, dayLabel, monthRows } from '@/utils/dates';
import { transactionTitle } from '@/utils/describe';
import { fixDraftIds, type DraftIds } from '@/utils/entry';
import { applyFilters, defaultFilters, inRange } from '@/utils/filters';
import { listNames } from '@/utils/format';
import { cleanAmount, rupeeText, rupeeValue } from '@/utils/keypad';
import { firstRepeat } from '@/utils/recurring';
import { compareWithPrevious, largestCategories, quarterSeries, reportSpan } from '@/utils/reports';
import { spendingBreakdown, totalsOf } from '@/utils/summary';

const SEP = '2026-09';
const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'no error',
    (e: Error) => e.message,
  );
const account = (id: string) => db.get().accounts.find((a) => a.id === id)!;
const entry = (id: string) => db.get().transactions.find((t) => t.id === id)!;

beforeEach(() => {
  mockConfig.latency = [0, 0];
  mockConfig.failNext = false;
  resetMockData();
});

describe('typed amounts', () => {
  it('keeps paise and drops what is not an amount', () => {
    expect(cleanAmount('99.5')).toBe('99.5');
    expect(cleanAmount('₹1,24,580.755')).toBe('124580.75');
    expect(cleanAmount('007')).toBe('7');
    expect(cleanAmount('.5')).toBe('0.5');
    expect(cleanAmount('12.3.4')).toBe('12.34');
    expect(cleanAmount('abc')).toBe('');
  });
  it('takes a comma for the decimal point when the keyboard has no other', () => {
    expect(cleanAmount('1,250,')).toBe('1250.');
  });
  it('shows a balance below zero as one, and reads it back', () => {
    expect(rupeeText(-1250.5, true)).toBe('−₹1,250.5');
    expect(rupeeValue('−₹1,250.5')).toBe(-1250.5);
    expect(rupeeText('-', true)).toBe('−');
    expect(rupeeText('₹-40', true)).toBe('−₹40');
    expect(rupeeText('-40')).toBe('₹40');
    expect(rupeeText('')).toBe('');
    expect(rupeeValue('')).toBe(0);
    expect(rupeeText(0.1 + 0.2)).toBe('₹0.3');
  });
});

describe('dates of older entries', () => {
  it('says the year once it is another one', () => {
    expect(dayLabel('2026-08-15', TODAY)).toBe('Sat 15 Aug');
    expect(dayLabel('2025-08-15', TODAY)).toBe('Fri 15 Aug 2025');
    expect(dayHeading('2025-08-15', TODAY)).toBe('Fri 15 Aug 2025');
  });
  it('names today and yesterday', () => {
    expect(dateLabel(undefined, TODAY)).toBe('Today');
    expect(dateLabel('2026-09-29', TODAY)).toBe('Yesterday');
    expect(dateLabel('2026-09-28', TODAY)).toBe('Mon 28 Sep');
  });
  it('lays a month out in weeks from Sunday', () => {
    const sep = monthRows('2026-09');
    expect(sep).toHaveLength(5);
    expect(sep[0]).toEqual([
      null,
      null,
      '2026-09-01',
      '2026-09-02',
      '2026-09-03',
      '2026-09-04',
      '2026-09-05',
    ]);
    expect(sep[4]).toEqual(['2026-09-27', '2026-09-28', '2026-09-29', '2026-09-30', null, null, null]);
    expect(monthRows('2028-02').flat().filter(Boolean)).toHaveLength(29);
  });
});

describe('a new entry starts on accounts and categories that exist', () => {
  const acc = (id: string, bookId?: string, archived = false) => ({ id, bookId, archived }) as Account;
  const cat = (id: string, name: string, kind: 'expense' | 'income', bookId?: string) =>
    ({ id, name, kind, bookId }) as Category;
  const accounts = [acc('home'), acc('bank'), acc('till', 'shop'), acc('gone', 'shop', true)];
  const categories = [
    cat('food', 'Food', 'expense'),
    cat('rent', 'Rent', 'expense'),
    cat('pay', 'Salary', 'income'),
    cat('stock', 'Stock', 'expense', 'shop'),
    cat('rent-shop', 'Rent', 'expense', 'shop'),
    cat('sales', 'Sales', 'income', 'shop'),
  ];
  const draft: DraftIds = {
    accountId: 'hdfc',
    fromId: 'hdfc',
    toId: 'cash',
    categoryId: 'demo',
    incomeSourceId: 'demo',
  };
  const settle = (d: DraftIds, active?: string) => ({
    ...d,
    ...fixDraftIds(d, accounts, categories, active),
  });

  it('starts in the book on show, with that book’s categories', () => {
    const d = settle(draft, 'shop');
    expect([d.accountId, d.fromId, d.categoryId, d.incomeSourceId]).toEqual([
      'till',
      'till',
      'stock',
      'sales',
    ]);
    // The other end of a transfer can be in another book
    expect(d.toId).toBe('home');
  });
  it('keeps an account the user chose in another book, and gives it that book’s category', () => {
    const chosen = settle(
      { ...settle(draft, PERSONAL_BOOK_ID), accountId: 'till', categoryId: 'rent' },
      PERSONAL_BOOK_ID,
    );
    expect([chosen.accountId, chosen.categoryId]).toEqual(['till', 'rent-shop']);
  });
  it('starts again in the new book once another one is on show', () => {
    expect(settle(settle(draft, 'shop'), PERSONAL_BOOK_ID).accountId).toBe('home');
  });
  it('never puts money in another book because this one has no account', () => {
    expect(settle(draft, 'empty-book').accountId).toBe('');
  });
  it('changes nothing the second time', () => {
    const d = settle(draft, 'shop');
    expect(fixDraftIds(d, accounts, categories, 'shop')).toEqual({});
  });
});

describe('business books', () => {
  it('starts with its own cash account and categories, apart from Personal', async () => {
    const book = await booksRepo.create('  Sharma Traders ');
    const s = db.get();
    expect(book.name).toBe('Sharma Traders');
    expect(s.accounts.filter((a) => a.bookId === book.id).map((a) => a.name)).toEqual([
      'Sharma Traders Cash',
    ]);
    expect(categoriesOf(s.categories, book.id, 'expense').map((c) => c.short)).toEqual([
      'Stock',
      'Rent',
      'Staff',
      'Utilities',
      'Travel',
      'Other',
    ]);
    expect(categoriesOf(s.categories, PERSONAL_BOOK_ID, 'expense')).toHaveLength(8);
    expect(await failure(booksRepo.create('sharma traders'))).toBe(
      "A book named 'sharma traders' already exists.",
    );
  });

  it('renames the cash account named after the book along with it', async () => {
    const book = await booksRepo.create('Shop');
    await booksRepo.rename(book.id, 'Sharma Traders');
    const mine = db.get().accounts.filter((a) => a.bookId === book.id);
    expect(mine.map((a) => a.name)).toEqual(['Sharma Traders Cash']);
    expect(await failure(booksRepo.rename(book.id, ' '))).toBe('Give the book a name.');
  });

  it('hides everything in a closed book and gives all of it back', async () => {
    const book = await booksRepo.create('Shop');
    const till = db.get().accounts.find((a) => a.bookId === book.id)!;
    const stock = categoriesOf(db.get().categories, book.id, 'expense')[0]!;
    const spent = await transactionsRepo.addExpense({
      amount: 3000,
      categoryId: stock.id,
      accountId: till.id,
    });
    const drawn = await transactionsRepo.addTransfer({ amount: 500, fromId: till.id, toId: 'cash' });
    const seen = async () => (await readRepo.transactions()).map((t) => t.id);

    await booksRepo.setClosed(book.id, true);
    const hidden = (await readRepo.accounts()).find((a) => a.id === till.id);
    expect([hidden?.archived, hidden?.inClosedBook]).toEqual([true, true]);
    expect((await seen()).includes(spent.id)).toBe(false);
    // Still what explains the balance of the Personal account it went to
    expect((await seen()).includes(drawn.id)).toBe(true);

    await booksRepo.setClosed(book.id, false);
    expect((await readRepo.accounts()).find((a) => a.id === till.id)?.archived).toBe(false);
    expect((await seen()).includes(spent.id)).toBe(true);
    expect(account(till.id).balance).toBe(-3500);
  });
});

describe('categories', () => {
  it('goes in one book, before the ones it started with', async () => {
    const book = await booksRepo.create('Shop');
    const c = await categoriesRepo.create({ name: 'Packing', kind: 'expense', icon: 'bag', bookId: book.id });
    expect(categoriesOf(db.get().categories, book.id, 'expense')[0]?.id).toBe(c.id);
    expect(categoriesOf(db.get().categories, PERSONAL_BOOK_ID, 'expense').some((x) => x.id === c.id)).toBe(
      false,
    );
    expect(
      await failure(
        categoriesRepo.create({ name: 'packing', kind: 'expense', icon: 'bag', bookId: book.id }),
      ),
    ).toBe("A category named 'packing' for type 'expense' already exists.");
  });

  it('renames the entries that were called after it, not the ones with their own title', async () => {
    const auto = await transactionsRepo.addExpense({ amount: 80, categoryId: 'food', accountId: 'hdfc' });
    const swiggy = db.get().transactions.find((t) => t.title === 'Swiggy')!;
    await categoriesRepo.update('food', { name: 'Eating out' });
    expect(entry(auto.id).title).toBe('Eating out');
    expect(entry(swiggy.id).title).toBe('Swiggy');
  });

  it('comes back as it was when a removed name is added again', async () => {
    await categoriesRepo.setRemoved('food', true);
    expect(categoriesOf(db.get().categories, PERSONAL_BOOK_ID, 'expense').some((c) => c.id === 'food')).toBe(
      false,
    );
    const again = await categoriesRepo.create({
      name: 'food',
      kind: 'expense',
      icon: 'food',
      bookId: PERSONAL_BOOK_ID,
    });
    expect(again.id).toBe('food');
  });
});

describe('changing an entry', () => {
  it('turns an expense into income and moves the balance both ways', async () => {
    const t = await transactionsRepo.addExpense({ amount: 99.5, categoryId: 'food', accountId: 'cash' });
    expect(account('cash').balance).toBe(3100.5);
    await transactionsRepo.update(t.id, { type: 'income', categoryId: 'salary' });
    expect(account('cash').balance).toBe(3299.5);
  });

  it('moves a transfer to other accounts', async () => {
    const t = await transactionsRepo.addTransfer({ amount: 1000, fromId: 'hdfc', toId: 'cash' });
    await transactionsRepo.update(t.id, { accountId: 'sbi', amount: 400 });
    expect([account('hdfc').balance, account('cash').balance]).toEqual([86450, 3600]);
  });

  it('titles a transfer after the names its accounts have now', () => {
    const accounts = [
      { id: 'a', name: 'Shop till' },
      { id: 'b', name: 'HDFC' },
    ] as Account[];
    const t = { type: 'transfer', title: 'Cash → HDFC', accountId: 'a', toAccountId: 'b' } as Transaction;
    expect(transactionTitle(t, accounts)).toBe('Shop till → HDFC');
    expect(transactionTitle({ ...t, title: 'Rent deposit' }, accounts)).toBe('Rent deposit');
    expect(transactionTitle(t, [])).toBe('Cash → HDFC');
  });
});

describe('changing an account', () => {
  it('leaves the balance alone unless one is given', async () => {
    await transactionsRepo.addExpense({ amount: 5000, categoryId: 'food', accountId: 'cash' });
    const { balance: _, ...rest } = account('cash');
    const saved = await accountsRepo.upsert({ ...rest, name: 'Wallet cash' });
    expect([saved.name, saved.balance]).toEqual(['Wallet cash', -1800]);
  });

  it('comes back from the archive', async () => {
    await accountsRepo.archive('cash');
    expect(account('cash').archived).toBe(true);
    await accountsRepo.restore('cash');
    expect(account('cash').archived).toBe(false);
  });
});

describe('looking at older months', () => {
  const at = (id: string, date: string, p: Partial<Transaction> = {}): Transaction => ({
    id,
    date,
    type: 'expense',
    title: id,
    amount: 100,
    repeats: 'never',
    ...p,
  });
  const txs = [at('now', '2026-09-02'), at('aug', '2026-08-31', { amount: 40 }), at('old', '2024-01-05')];
  const seen = (xs: Transaction[]) => xs.map((t) => t.id);

  it('reaches every entry with All time', () => {
    expect(seen(inRange(txs, 'All time', TODAY))).toEqual(['now', 'aug', 'old']);
    expect(seen(inRange(txs, 'Last month', TODAY))).toEqual(['aug']);
    expect(totalsOf(inRange(txs, '3 months', TODAY)).spent).toBe(140);
  });

  it('finds a transfer by either of its accounts', () => {
    const moved = [at('t', '2026-09-02', { type: 'transfer', accountId: 'a', toAccountId: 'b' })];
    const by = (id: string) => applyFilters(moved, { ...defaultFilters, accountIds: [id] }, TODAY);
    expect([by('a').length, by('b').length, by('c').length]).toEqual([1, 1, 0]);
  });
});

describe('reports and budgets use the categories a person has', () => {
  const cat = (id: string, short: string, bookId?: string): Category => ({
    id,
    name: short,
    short,
    icon: 'tag',
    kind: 'expense',
    bookId,
  });
  const spend = (categoryId: string, amount: number): Transaction => ({
    id: categoryId + amount,
    type: 'expense',
    title: 'x',
    amount,
    categoryId,
    date: '2026-09-10',
    repeats: 'never',
  });

  it('shows one slice for a category two books both have', () => {
    const cats = [cat('r1', 'Rent', 'b1'), cat('r2', 'Rent', 'b2'), cat('s', 'Stock', 'b1')];
    const b = spendingBreakdown([spend('r1', 100), spend('r2', 50), spend('s', 300)], SEP, cats);
    expect(b.slices.map((x) => [x.label, x.amount])).toEqual([
      ['Stock', 300],
      ['Rent', 150],
    ]);
    // No two slices share a colour
    expect(new Set(b.slices.map((x) => x.token)).size).toBe(2);
  });

  it('compares the largest categories of the two months', () => {
    const history = [{ month: '2026-08', income: 0, spent: 900, byCategory: { tea: 900 }, netWorth: 0 }];
    const cats = [cat('pens', 'Pens'), cat('tea', 'Tea'), cat('stock', 'Stock')];
    const rows = largestCategories(history, [spend('stock', 500)], SEP, cats);
    expect(rows.map((c) => c.id)).toEqual(['tea', 'stock']);
  });

  it('suggests a budget the server accepts: no limit of ₹0, and it adds up', () => {
    const txs = [spend('big', 16000), spend('b', 120), spend('c', 90), spend('d', 60)];
    const top = topByAverage([], txs, ['d', 'none', 'c', 'big', 'b'], SEP);
    expect(top).toEqual(['big', 'b', 'c', 'd']);
    const { total, split } = suggestBudget([], txs, top, SEP);
    // One month of use is averaged over that month, not over three
    expect(total).toBe(18000);
    expect(split).toEqual({ big: 17700, b: 100, c: 100, d: 100 });
    expect(suggestBudget([], [], [], SEP)).toEqual({ total: 0, split: {} });
  });

  it('suggests the four largest from the demo data', () => {
    const mine = categoriesOf(seed.categories, PERSONAL_BOOK_ID, 'expense').map((c) => c.id);
    expect(topByAverage(seed.history, seed.transactions, mine, SEP)).toEqual([
      'bills',
      'food',
      'transport',
      'shopping',
    ]);
    expect(listNames(['Bills', 'Food', 'Transport'])).toBe('Bills, Food and Transport');
  });
});

describe('report periods', () => {
  it('uses calendar quarters and the April to March year', () => {
    expect(reportSpan('quarter', '2026-12')).toMatchObject({
      months: ['2026-10', '2026-11', '2026-12'],
      previous: ['2026-07', '2026-08', '2026-09'],
      title: 'October – December 2026',
      previousLabel: 'Jul–Sep',
    });
    expect(reportSpan('quarter', '2026-01').previous).toEqual(['2025-10', '2025-11', '2025-12']);
    for (const month of ['2026-04', '2026-12', '2027-03']) {
      const year = reportSpan('year', month);
      expect([year.months[0], year.months.at(-1), year.label, year.previousLabel]).toEqual([
        '2026-04',
        '2027-03',
        '2026–27',
        '2025–26',
      ]);
    }
  });

  it('adds up every month of the period, and compares it with the one before', () => {
    const on = (date: string, amount: number): Transaction => ({
      id: date,
      type: 'expense',
      title: 'Rent',
      amount,
      categoryId: 'rent',
      accountId: 'a',
      date,
      repeats: 'never',
    });
    const txs = [on('2026-12-05', 100), on('2026-10-01', 50), on('2026-09-30', 60)];
    const history = [
      { month: '2026-08', income: 0, spent: 40, byCategory: { rent: 40 }, netWorth: 0 },
      { month: '2026-09', income: 0, spent: 60, byCategory: { rent: 60 }, netWorth: 0 },
    ];
    const [row] = compareWithPrevious(history, txs, reportSpan('quarter', '2026-12'), [
      { id: 'rent', label: 'Rent' },
    ]);
    expect(row).toMatchObject({ current: 150, previous: 100, change: 50 });
    expect(quarterSeries(txs, '2026-12', 'quarter').map((q) => [q.label, q.spent])).toEqual([
      ['Jan–Mar', 0],
      ['Apr–Jun', 0],
      ['Jul–Sep', 60],
      ['Oct–Dec', 150],
    ]);
    // The year shows only the quarters that have started
    expect(quarterSeries(txs, '2026-08', 'year').map((q) => q.label)).toEqual(['Apr–Jun', 'Jul–Sep']);
  });
});

describe('repeating an entry', () => {
  it('starts the month after, on the last day when the month is shorter', () => {
    expect(firstRepeat('2026-12-25', '2026-12-25')).toBe('2027-01-25');
    expect(firstRepeat('2027-01-31', '2027-01-31')).toBe('2027-02-28');
  });

  it('never starts in the past for an old entry', () => {
    expect(firstRepeat('2026-08-10', '2026-12-25')).toBe('2027-01-10');
    expect(firstRepeat('2026-08-25', '2026-12-25')).toBe('2027-01-25');
    expect(firstRepeat('2026-08-28', '2026-12-25')).toBe('2026-12-28');
  });
});
