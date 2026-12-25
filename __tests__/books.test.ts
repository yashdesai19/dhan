import type { Account, Category, Transaction } from '@/types/domain';
import { ALL_BOOKS_ID, PERSONAL_BOOK_ID, bookHistory, profitAndLoss, scopeToBook } from '@/utils/books';
import { categoriesOf, categoryOptions, isAutoTitle, sameCategoryIn, shortLabel } from '@/utils/categories';
import { monthTotals } from '@/utils/summary';

const account = (id: string, bookId?: string): Account => ({
  id,
  name: id,
  type: 'bank',
  subtitle: '',
  balance: 0,
  includeInTotal: true,
  archived: false,
  bookId,
});
const tx = (id: string, p: Partial<Transaction>): Transaction => ({
  id,
  type: 'expense',
  title: id,
  amount: 100,
  date: '2026-09-10',
  repeats: 'never',
  ...p,
});
const category = (
  id: string,
  name: string,
  kind: 'expense' | 'income',
  p: Partial<Category> = {},
): Category => ({ id, name, short: shortLabel(name, kind), icon: 'tag', kind, ...p });

const accounts = [account('home'), account('shop', 'b1')];
const transactions = [
  tx('groceries', { accountId: 'home', amount: 500 }),
  tx('stock', { accountId: 'shop', amount: 3000, categoryId: 'stock' }),
  tx('sale', { accountId: 'shop', type: 'income', amount: 10000, categoryId: 'sales' }),
  tx('drawings', { accountId: 'shop', toAccountId: 'home', type: 'transfer', amount: 2000 }),
];
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('scopeToBook', () => {
  it('treats an account with no book as Personal', () => {
    expect(ids(scopeToBook(accounts, transactions, PERSONAL_BOOK_ID).accounts)).toEqual(['home']);
  });

  it('keeps a book to its own entries and shows a cross-book transfer in both', () => {
    expect(ids(scopeToBook(accounts, transactions, 'b1').transactions)).toEqual([
      'stock',
      'sale',
      'drawings',
    ]);
    expect(ids(scopeToBook(accounts, transactions, PERSONAL_BOOK_ID).transactions)).toEqual([
      'groceries',
      'drawings',
    ]);
  });

  it('returns everything for All', () => {
    expect(scopeToBook(accounts, transactions, ALL_BOOKS_ID).transactions).toHaveLength(4);
  });

  it('never counts taking money out of a business as income or spending', () => {
    const business = monthTotals(scopeToBook(accounts, transactions, 'b1').transactions, '2026-09');
    const personal = monthTotals(
      scopeToBook(accounts, transactions, PERSONAL_BOOK_ID).transactions,
      '2026-09',
    );
    expect(business).toMatchObject({ income: 10000, spent: 3000 });
    expect(personal).toMatchObject({ income: 0, spent: 500 });
  });
});

describe('profitAndLoss', () => {
  const categories = [category('stock', 'Stock', 'expense'), category('sales', 'Sales', 'income')];

  it('adds up by category and works out profit and margin', () => {
    const pl = profitAndLoss(scopeToBook(accounts, transactions, 'b1').transactions, '2026-09', categories);
    expect(pl.income).toEqual([{ id: 'sales', label: 'Sales', amount: 10000 }]);
    expect(pl.expenses).toEqual([{ id: 'stock', label: 'Stock', amount: 3000 }]);
    expect(pl).toMatchObject({ profit: 7000, margin: 70 });
  });

  it('has a zero margin with no income', () => {
    expect(profitAndLoss([tx('x', {})], '2026-09', []).margin).toBe(0);
  });
});

it('bookHistory lists the closed months before the current one, oldest first', () => {
  const h = bookHistory(transactions, '2026-10', 2);
  expect(h.map((m) => m.month)).toEqual(['2026-08', '2026-09']);
  expect(h[1]).toMatchObject({ income: 10000, spent: 3500 });
});

describe('each book has its own categories', () => {
  const categories = [
    category('food', 'Food', 'expense'),
    category('rent-1', 'Rent', 'expense', { bookId: 'b1' }),
    category('old', 'Tea', 'expense', { bookId: 'b1', removed: true }),
    category('other-1', 'Other business expense', 'expense', { bookId: 'b1' }),
    category('in-1', 'Other business income', 'income', { bookId: 'b1' }),
    category('rent-2', 'rent', 'expense', { bookId: 'b2' }),
  ];
  const books = [
    { id: 'b1', name: 'Sharma Traders', kind: 'business' as const },
    { id: 'b2', name: 'Cafe', kind: 'business' as const },
  ];

  it('offers a book only its own, without the removed ones', () => {
    expect(ids(categoriesOf(categories, 'b1', 'expense'))).toEqual(['rent-1', 'other-1']);
    expect(ids(categoriesOf(categories, 'b1', 'income'))).toEqual(['in-1']);
    expect(ids(categoriesOf(categories, PERSONAL_BOOK_ID, 'expense'))).toEqual(['food']);
  });

  it('keeps a category of the same name when an entry moves to another book', () => {
    expect(sameCategoryIn(categories, 'rent-1', 'b2', 'expense')?.id).toBe('rent-2');
    expect(sameCategoryIn(categories, 'other-1', 'b2', 'expense')).toBeUndefined();
    expect(sameCategoryIn(categories, 'old', 'b1', 'expense')).toBeUndefined();
  });

  it('tells apart two that would read the same', () => {
    const label = (xs: Category[]) => categoryOptions(xs, books).map((o) => o.label);
    expect(label(categoriesOf(categories, 'b1', 'expense'))).toEqual(['Rent', 'Other']);
    expect(label(categories.filter((c) => c.short === 'Other'))).toEqual([
      'Other business expense',
      'Other business income',
    ]);
    const twoRents = [
      category('x', 'Rent', 'expense', { bookId: 'b1' }),
      category('y', 'Rent', 'expense', { bookId: 'b2' }),
    ];
    expect(label(twoRents)).toEqual(['Rent · Sharma Traders', 'Rent · Cafe']);
  });

  it('knows a title it made up from one the user wrote', () => {
    const stock = category('s', 'Stock purchase', 'expense');
    expect(['', 'Expense', 'Stock', 'Stock purchase'].every((t) => isAutoTitle(t, stock))).toBe(true);
    expect(isAutoTitle('Gupta Wholesale', stock)).toBe(false);
  });
});
