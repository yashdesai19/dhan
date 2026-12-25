// Budget maths (spec §6 invariants: ₹17,100 of ₹24,000, ₹6,900 left).
import type { Budget, ID, MonthHistory, MonthKey, Rupees, Transaction } from '@/types/domain';
import { daysInMonth, monthOf, parts, shiftMonth } from './dates';
import { percent } from './format';
import { toPaise } from './splits';
import { categoryTotals } from './summary';

export type BudgetTone = 'ok' | 'warn' | 'over';

export interface CategoryBudgetStatus {
  categoryId: ID;
  /** The month's limit, with what rolled over from the month before. */
  limit: Rupees;
  /** The part of the limit that rolled over. */
  carried: Rupees;
  spent: Rupees;
  left: Rupees;
  pct: number;
  tone: BudgetTone;
}

export interface BudgetStatus {
  month: MonthKey;
  limit: Rupees;
  spent: Rupees;
  left: Rupees;
  pct: number;
  /** Days left in the month, counting today. */
  daysLeft: number;
  perDay: Rupees;
  categories: CategoryBudgetStatus[];
}

export function toneFor(pct: number, warnAt: number): BudgetTone {
  if (pct > 100) return 'over';
  if (pct >= warnAt) return 'warn';
  return 'ok';
}

export function daysLeftInMonth(month: MonthKey, today: string): number {
  if (monthOf(today) !== month) return monthOf(today) < month ? daysInMonth(month) : 0;
  return daysInMonth(month) - parts(today).d + 1;
}

/** What rolls over into `month`: the part of a limit that was still there when the last one ended. */
function carriedInto(
  month: MonthKey,
  budgets: readonly Budget[],
  txs: readonly Transaction[],
): Record<ID, Rupees> {
  const last = shiftMonth(month, -1);
  const rolling = budgets.find((b) => b.month === last)?.categories.filter((c) => c.rollover) ?? [];
  if (!rolling.length) return {};
  const before = carriedInto(last, budgets, txs);
  const spent = categoryTotals(txs, last);
  return Object.fromEntries(
    rolling.map(({ categoryId: id, limit }) => [
      id,
      Math.max(0, toPaise(limit + (before[id] ?? 0) - (spent[id] ?? 0))),
    ]),
  );
}

/** How a month's budget is doing, or null when that month has none. */
export function monthBudget(
  budgets: readonly Budget[] | undefined,
  txs: readonly Transaction[],
  month: MonthKey,
  today: string,
): BudgetStatus | null {
  const all = budgets ?? [];
  // Nothing has rolled over yet into a month that hasn't begun
  const carried = month <= monthOf(today) ? carriedInto(month, all, txs) : {};
  return budgetStatus(
    all.find((b) => b.month === month),
    txs,
    month,
    today,
    carried,
  );
}

export function budgetStatus(
  budget: Budget | undefined,
  txs: readonly Transaction[],
  month: MonthKey,
  today: string,
  rolledOver: Record<ID, Rupees> = {},
): BudgetStatus | null {
  if (!budget || budget.categories.length === 0) return null;
  const totals = categoryTotals(txs, month);
  const categories = budget.categories.map<CategoryBudgetStatus>((c) => {
    const spent = toPaise(totals[c.categoryId] ?? 0);
    const carried = rolledOver[c.categoryId] ?? 0;
    const limit = toPaise(c.limit + carried);
    const pct = percent(spent, limit);
    return {
      categoryId: c.categoryId,
      limit,
      carried,
      spent,
      left: toPaise(limit - spent),
      pct,
      tone: spent > limit ? 'over' : toneFor(pct, c.warnAtPercent),
    };
  });
  const limit = toPaise(categories.reduce((s, c) => s + c.limit, 0));
  const spent = toPaise(categories.reduce((s, c) => s + c.spent, 0));
  const left = toPaise(limit - spent);
  const daysLeft = daysLeftInMonth(month, today);
  return {
    month,
    limit,
    spent,
    left,
    pct: percent(spent, limit),
    daysLeft,
    perDay: daysLeft > 0 ? Math.round(Math.max(0, left) / daysLeft) : 0,
    categories,
  };
}

/** Spending projected to month end at the current daily pace. */
export function projectedSpend(spent: Rupees, month: MonthKey, today: string): Rupees {
  if (monthOf(today) !== month) return spent;
  const day = parts(today).d;
  return Math.round((spent / day) * daysInMonth(month));
}

/** Spend for a category over [month-2, month-1, month], closed months from history. */
export function categoryHistory(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  categoryId: ID,
  month: MonthKey,
): { month: MonthKey; spent: Rupees }[] {
  return [-2, -1, 0].map((delta) => {
    const m = shiftMonth(month, delta);
    const closed = delta === 0 ? undefined : history.find((h) => h.month === m);
    const totals = closed ? closed.byCategory : categoryTotals(txs, m);
    return { month: m, spent: totals[categoryId] ?? 0 };
  });
}

const lastDay = (month: MonthKey) => `${month}-${daysInMonth(month)}`;

/**
 * Which of the last three months an average is taken over: the ones with any spending, so that the
 * months before someone started using the app don't count as months without spending. The month still
 * running would pull the average down, so it counts from its last week on, or when it is all there is.
 */
function averagedMonths(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  month: MonthKey,
  today: string,
): Set<MonthKey> {
  const used = [-2, -1, 0]
    .map((delta) => shiftMonth(month, delta))
    .filter(
      (m) =>
        (m !== month && history.some((h) => h.month === m && h.spent > 0)) ||
        txs.some((t) => t.type === 'expense' && monthOf(t.date) === m),
    );
  const closed = used.filter((m) => m !== month);
  return new Set(closed.length > 0 && daysLeftInMonth(month, today) > 7 ? closed : used);
}

export function threeMonthAverage(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  categoryId: ID,
  month: MonthKey,
  today: string = lastDay(month),
): Rupees {
  const months = averagedMonths(history, txs, month, today);
  const rows = categoryHistory(history, txs, categoryId, month).filter((r) => months.has(r.month));
  return Math.round(rows.reduce((s, r) => s + r.spent, 0) / Math.max(1, rows.length));
}

/** The categories to budget first: the ones with the largest 3-month average. */
export function topByAverage(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  categoryIds: readonly ID[],
  month: MonthKey,
  today: string = lastDay(month),
  n = 4,
): ID[] {
  return categoryIds
    .map((id) => ({ id, avg: threeMonthAverage(history, txs, id, month, today) }))
    .filter((x) => x.avg > 0)
    .sort((a, b) => b.avg - a.avg)
    .slice(0, n)
    .map((x) => x.id);
}

/**
 * Budget suggestion (Budget empty state): 3-month average of the budgeted categories plus
 * 10% breathing room, rounded to the nearest ₹1,000, split by each category's average. The largest
 * takes what rounding leaves over; one too small for a limit of its own is left out.
 */
export function suggestBudget(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  categoryIds: readonly ID[],
  month: MonthKey,
  today: string = lastDay(month),
): { total: Rupees; split: Record<ID, Rupees> } {
  const avgs = categoryIds.map((id) => ({ id, avg: threeMonthAverage(history, txs, id, month, today) }));
  const base = avgs.reduce((s, a) => s + a.avg, 0);
  const total = Math.round((base * 1.1) / 1000) * 1000;
  const split: Record<ID, Rupees> = {};
  const [largest, ...rest] = [...avgs].sort((a, b) => b.avg - a.avg);
  if (!largest || total === 0) return { total, split };
  let left = total;
  for (const a of rest) {
    const v = Math.round((total * (a.avg / base)) / 100) * 100;
    if (v === 0) continue;
    split[a.id] = v;
    left -= v;
  }
  split[largest.id] = left;
  return { total, split };
}
