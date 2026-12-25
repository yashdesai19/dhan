// Report selectors: the period on show, its chart, comparison with the one before, top expenses.
import type { Category, ID, MonthHistory, MonthKey, Rupees, Transaction } from '@/types/domain';
import { monthName, monthYear, shiftMonth } from './dates';
import { categoryTotals, inMonth, monthTotals, type Months } from './summary';

export type Period = 'month' | 'quarter' | 'year';

export interface ReportSpan {
  months: MonthKey[];
  /** The same length of time just before. */
  previous: MonthKey[];
  /** "December 2026", "October – December 2026", "April 2026 – March 2027" */
  title: string;
  /** "December", "Oct–Dec", "2026–27" */
  label: string;
  previousLabel: string;
}

const run = (start: MonthKey, count: number) => Array.from({ length: count }, (_, i) => shiftMonth(start, i));
const quarterStart = (month: MonthKey) => shiftMonth(month, -((Number(month.slice(5, 7)) - 1) % 3));
const quarterLabel = (start: MonthKey) => `${monthName(start)}–${monthName(shiftMonth(start, 2))}`;

/** The month, quarter or financial year (April to March) that `month` is in. */
export function reportSpan(period: Period, month: MonthKey): ReportSpan {
  if (period === 'month') {
    const previous = shiftMonth(month, -1);
    return {
      months: [month],
      previous: [previous],
      title: monthYear(month),
      label: monthName(month, true),
      previousLabel: monthName(previous, true),
    };
  }
  if (period === 'quarter') {
    const start = quarterStart(month);
    const before = shiftMonth(start, -3);
    return {
      months: run(start, 3),
      previous: run(before, 3),
      title: `${monthName(start, true)} – ${monthYear(shiftMonth(start, 2))}`,
      label: quarterLabel(start),
      previousLabel: quarterLabel(before),
    };
  }
  const start = shiftMonth(month, -((Number(month.slice(5, 7)) + 8) % 12));
  const before = shiftMonth(start, -12);
  const years = (m: MonthKey) => `${m.slice(0, 4)}–${shiftMonth(m, 11).slice(2, 4)}`;
  return {
    months: run(start, 12),
    previous: run(before, 12),
    title: `${monthYear(start)} – ${monthYear(shiftMonth(start, 11))}`,
    label: years(start),
    previousLabel: years(before),
  };
}

/** Income and spending by quarter: the last four, or for a year its quarters so far. */
export function quarterSeries(
  txs: readonly Transaction[],
  month: MonthKey,
  period: 'quarter' | 'year',
): MonthPoint[] {
  const last = quarterStart(month);
  const first = period === 'year' ? reportSpan('year', month).months[0]! : shiftMonth(last, -9);
  return [0, 3, 6, 9]
    .map((d) => shiftMonth(first, d))
    .filter((start) => start <= last)
    .map((start) => {
      const { income, spent } = monthTotals(txs, run(start, 3));
      return { month: start, label: quarterLabel(start), income, spent };
    });
}

export interface MonthPoint {
  month: MonthKey;
  label: string;
  income: Rupees;
  spent: Rupees;
}

export function sixMonthSeries(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  month: MonthKey,
): MonthPoint[] {
  return [-5, -4, -3, -2, -1, 0].map((d) => {
    const m = shiftMonth(month, d);
    if (d === 0) {
      const t = monthTotals(txs, m);
      return { month: m, label: monthName(m), income: t.income, spent: t.spent };
    }
    const h = history.find((x) => x.month === m);
    return { month: m, label: monthName(m), income: h?.income ?? 0, spent: h?.spent ?? 0 };
  });
}

export interface Comparison {
  id: string;
  label: string;
  previous: Rupees;
  current: Rupees;
  /** Rounded % change. */
  change: number;
}

function spentBefore(history: readonly MonthHistory[], span: ReportSpan) {
  const byCategory: Record<ID, Rupees> = {};
  let spent = 0;
  for (const h of history) {
    if (!span.previous.includes(h.month)) continue;
    spent += h.spent;
    for (const [id, amount] of Object.entries(h.byCategory)) byCategory[id] = (byCategory[id] ?? 0) + amount;
  }
  return { spent, byCategory };
}

export function compareWithPrevious(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  month: MonthKey | ReportSpan,
  rows: readonly { id: string; label: string }[],
): Comparison[] {
  const span = typeof month === 'string' ? reportSpan('month', month) : month;
  const prev = spentBefore(history, span);
  const cur = categoryTotals(txs, span.months);
  const curTotal = monthTotals(txs, span.months).spent;
  return rows.map((r) => {
    const previous = r.id === 'total' ? prev.spent : (prev.byCategory[r.id] ?? 0);
    const current = r.id === 'total' ? curTotal : (cur[r.id] ?? 0);
    const change = previous === 0 ? 0 : Math.round(((current - previous) / previous) * 100);
    return { id: r.id, label: r.label, previous, current, change };
  });
}

/** The categories worth comparing: the largest of this period and the one before it together. */
export function largestCategories(
  history: readonly MonthHistory[],
  txs: readonly Transaction[],
  month: MonthKey | ReportSpan,
  categories: readonly Category[],
  n = 4,
): Category[] {
  const span = typeof month === 'string' ? reportSpan('month', month) : month;
  const cur = categoryTotals(txs, span.months);
  const prev = spentBefore(history, span).byCategory;
  const size = (id: ID) => (cur[id] ?? 0) + (prev[id] ?? 0);
  return categories
    .filter((c) => size(c.id) > 0)
    .sort((a, b) => size(b.id) - size(a.id))
    .slice(0, n);
}

export function topExpenses(txs: readonly Transaction[], month: Months, n = 4): Transaction[] {
  return inMonth(txs, month)
    .filter((t) => t.type === 'expense')
    .sort((a, b) => b.amount - a.amount)
    .slice(0, n);
}
