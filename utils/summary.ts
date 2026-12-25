// Pure selectors over transactions and accounts. Every total shown in the UI comes from here.
import type { Account, Category, ChartToken, ID, MonthKey, Rupees, Transaction } from '@/types/domain';
import { monthOf } from './dates';
import { percent } from './format';

export function activeAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter((a) => !a.archived);
}

export function netBalance(accounts: readonly Account[]): { total: Rupees; count: number } {
  const counted = accounts.filter((a) => a.includeInTotal && !a.archived);
  return { total: counted.reduce((s, a) => s + a.balance, 0), count: counted.length };
}

/** One month, or several taken together (a quarter, a year). */
export type Months = MonthKey | readonly MonthKey[];

export function inMonth(txs: readonly Transaction[], months: Months): Transaction[] {
  // Works for both: a month key is text, and every key has the same length
  return txs.filter((t) => months.includes(monthOf(t.date)));
}

export interface MonthTotals {
  income: Rupees;
  spent: Rupees;
  net: Rupees;
  savingsRate: number;
}

/**
 * What a transaction adds to spending: an expense in full, and for a group expense you paid,
 * your own share (what you didn't lend). Transfers move money between your own accounts.
 */
export function spentOn(t: Transaction): Rupees {
  if (t.type === 'expense') return t.amount;
  if (t.type === 'split') return Math.max(0, t.amount - (t.lentAmount ?? 0));
  return 0;
}

export function totalsOf(txs: readonly Transaction[]): MonthTotals {
  let income = 0;
  let spent = 0;
  for (const t of txs) {
    if (t.type === 'income') income += t.amount;
    else spent += spentOn(t);
  }
  const net = income - spent;
  return { income, spent, net, savingsRate: percent(net, income) };
}

export const monthTotals = (txs: readonly Transaction[], month: Months): MonthTotals =>
  totalsOf(inMonth(txs, month));

export function categoryTotals(txs: readonly Transaction[], month: Months): Record<ID, Rupees> {
  const out: Record<ID, Rupees> = {};
  for (const t of inMonth(txs, month)) {
    if (t.type !== 'expense' || !t.categoryId) continue;
    out[t.categoryId] = (out[t.categoryId] ?? 0) + t.amount;
  }
  return out;
}

export function categoryCounts(txs: readonly Transaction[], month: MonthKey): Record<ID, number> {
  const out: Record<ID, number> = {};
  for (const t of inMonth(txs, month)) {
    if (!t.categoryId) continue;
    out[t.categoryId] = (out[t.categoryId] ?? 0) + 1;
  }
  return out;
}

export interface BreakdownSlice {
  id: ID;
  label: string;
  amount: Rupees;
  /** Share of total spending, 0–100 with one decimal. */
  share: number;
  token: ChartToken;
}

const CHART_COLOURS: ChartToken[] = ['chart1', 'chart2', 'chart3', 'chart4'];

/**
 * Home "Where it went": the four largest categories, then the rest of the month's spending as Other
 * (your share of group expenses has no category, so it is part of that). Two books can have the same
 * category; with both on show it is one slice.
 */
export function spendingBreakdown(
  txs: readonly Transaction[],
  month: Months,
  categories: readonly Category[],
): { total: Rupees; slices: BreakdownSlice[] } {
  const total = monthTotals(txs, month).spent;
  const named = new Map<string, { id: ID; amount: Rupees; token?: ChartToken }>();
  for (const [id, amount] of Object.entries(categoryTotals(txs, month))) {
    const cat = categories.find((c) => c.id === id);
    if (!cat || cat.short === 'Other') continue;
    const same = named.get(cat.short);
    if (same) same.amount += amount;
    else named.set(cat.short, { id, amount, token: cat.chartToken });
  }
  const largest = [...named].sort((a, b) => b[1].amount - a[1].amount).slice(0, CHART_COLOURS.length);
  // The usual categories keep their colour; the others share the ones left
  const spare = CHART_COLOURS.filter((t) => !largest.some(([, x]) => x.token === t));
  const share = (v: number) => (total === 0 ? 0 : Math.round((v / total) * 1000) / 10);
  const slices = largest.map(([label, x]): BreakdownSlice => ({
    id: x.id,
    label,
    amount: x.amount,
    share: share(x.amount),
    token: x.token ?? spare.shift() ?? 'chart5',
  }));
  const other = Math.round((total - slices.reduce((s, x) => s + x.amount, 0)) * 100) / 100;
  if (other > 0)
    slices.push({ id: 'other', label: 'Other', amount: other, share: share(other), token: 'chart5' });
  return { total, slices };
}

export function merchantTotal(txs: readonly Transaction[], month: MonthKey, title: string): Rupees {
  return inMonth(txs, month)
    .filter((t) => t.type === 'expense' && t.title === title)
    .reduce((s, t) => s + t.amount, 0);
}

export interface AccountActivity {
  in: Rupees;
  out: Rupees;
  moved: Rupees;
}

/**
 * Account details KPIs: money in, money paid out, and transfers moved out this month. A group expense
 * paid from the account left it in full, whatever the others owe you for it.
 */
export function accountActivity(
  txs: readonly Transaction[],
  accountId: ID,
  month: MonthKey,
): AccountActivity {
  const res: AccountActivity = { in: 0, out: 0, moved: 0 };
  for (const t of inMonth(txs, month)) {
    if (t.type === 'income' && t.accountId === accountId) res.in += t.amount;
    if (t.type === 'transfer' && t.toAccountId === accountId) res.in += t.amount;
    if ((t.type === 'expense' || t.type === 'split') && t.accountId === accountId) res.out += t.amount;
    if (t.type === 'transfer' && t.accountId === accountId) res.moved += t.amount;
  }
  return res;
}

export function sortNewestFirst(txs: readonly Transaction[]): Transaction[] {
  return [...txs].sort((a, b) =>
    a.date === b.date ? (b.time ?? '').localeCompare(a.time ?? '') : b.date.localeCompare(a.date),
  );
}

export function groupByDay(txs: readonly Transaction[]): { date: string; items: Transaction[] }[] {
  const out: { date: string; items: Transaction[] }[] = [];
  for (const t of sortNewestFirst(txs)) {
    const last = out.at(-1);
    if (last && last.date === t.date) last.items.push(t);
    else out.push({ date: t.date, items: [t] });
  }
  return out;
}

/** Effect of a transaction on account balances, used by mutations and undo. */
export function balanceEffects(
  t: Pick<Transaction, 'type' | 'amount' | 'accountId' | 'toAccountId'>,
): Record<ID, Rupees> {
  const fx: Record<ID, Rupees> = {};
  const add = (id: ID | undefined, v: number) => {
    if (id) fx[id] = (fx[id] ?? 0) + v;
  };
  switch (t.type) {
    case 'expense':
    case 'split':
      add(t.accountId, -t.amount);
      break;
    case 'income':
      add(t.accountId, t.amount);
      break;
    case 'transfer':
      add(t.accountId, -t.amount);
      add(t.toAccountId, t.amount);
      break;
  }
  return fx;
}

export function applyEffects(
  accounts: readonly Account[],
  fx: Record<ID, Rupees>,
  direction: 1 | -1 = 1,
): Account[] {
  return accounts.map((a) => (fx[a.id] ? { ...a, balance: a.balance + direction * (fx[a.id] ?? 0) } : a));
}
