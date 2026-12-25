// Books keep a business's money apart from personal money. An account with no bookId is Personal.
import type {
  Account,
  Book,
  Category,
  ID,
  MonthHistory,
  MonthKey,
  Rupees,
  Transaction,
} from '@/types/domain';
import { PERSONAL_BOOK_ID, bookOf } from './categories';
import { shiftMonth } from './dates';
import { categoryTotals, inMonth, monthTotals, spentOn, type Months } from './summary';

export { PERSONAL_BOOK_ID } from './categories';
export const ALL_BOOKS_ID = 'all';
export const PERSONAL_BOOK: Book = { id: PERSONAL_BOOK_ID, name: 'Personal', kind: 'personal' };

/**
 * The accounts and transactions of one book. A transfer between books shows in both, and is never
 * income or spending, so taking money out of a business doesn't change its profit.
 */
export function scopeToBook(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
  bookId: ID,
): { accounts: Account[]; transactions: Transaction[] } {
  if (bookId === ALL_BOOKS_ID) return { accounts: [...accounts], transactions: [...transactions] };
  const inBook = accounts.filter((a) => bookOf(a) === bookId);
  const ids = new Set(inBook.map((a) => a.id));
  return {
    accounts: inBook,
    transactions: transactions.filter((t) =>
      t.accountId
        ? ids.has(t.accountId) || (!!t.toAccountId && ids.has(t.toAccountId))
        : bookId === PERSONAL_BOOK_ID,
    ),
  };
}

/** Closed months rebuilt from a book's own transactions (the server's history covers all books). */
export function bookHistory(
  transactions: readonly Transaction[],
  month: MonthKey,
  count = 5,
): MonthHistory[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(month, i - count)).map((m) => {
    const { income, spent } = monthTotals(transactions, m);
    return { month: m, income, spent, byCategory: categoryTotals(transactions, m), netWorth: 0 };
  });
}

export interface ProfitLine {
  id: ID;
  label: string;
  amount: Rupees;
}

export interface ProfitAndLoss {
  income: ProfitLine[];
  expenses: ProfitLine[];
  totalIncome: Rupees;
  totalExpenses: Rupees;
  profit: Rupees;
  /** Profit as a share of income, whole percent; 0 with no income. */
  margin: number;
}

export function profitAndLoss(
  transactions: readonly Transaction[],
  month: Months,
  categories: readonly Category[],
): ProfitAndLoss {
  const lines = (type: 'income' | 'expense'): ProfitLine[] => {
    const totals = new Map<ID, Rupees>();
    for (const t of inMonth(transactions, month)) {
      if (t.type !== type) continue;
      const id = t.categoryId ?? 'uncategorised';
      totals.set(id, (totals.get(id) ?? 0) + t.amount);
    }
    return [...totals]
      .map(([id, amount]) => ({
        id,
        amount,
        label: categories.find((c) => c.id === id)?.short ?? 'Uncategorised',
      }))
      .sort((a, b) => b.amount - a.amount);
  };
  const income = lines('income');
  const expenses = lines('expense');
  // A group expense has no category, but your own share of one you paid is spending like the rest
  const shares = inMonth(transactions, month)
    .filter((t) => t.type === 'split')
    .reduce((s, t) => s + spentOn(t), 0);
  if (shares > 0) expenses.push({ id: 'splits', label: 'Your share of group expenses', amount: shares });
  const sum = (xs: ProfitLine[]) => xs.reduce((s, x) => s + x.amount, 0);
  const totalIncome = sum(income);
  const totalExpenses = sum(expenses);
  const profit = totalIncome - totalExpenses;
  return {
    income,
    expenses,
    totalIncome,
    totalExpenses,
    profit,
    margin: totalIncome === 0 ? 0 : Math.round((profit / totalIncome) * 100),
  };
}
