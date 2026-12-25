// Recurring payments (spec §6: October outgoing ₹14,391 across 9 payments; subscriptions ₹2,692 a month).
import type { ISODate, MonthKey, Recurring, Rupees } from '@/types/domain';
import { addDays, daysInMonth, monthOf, shiftMonth } from './dates';

export const LIST_SUBSCRIPTION_FROM = 1000;

/**
 * When an entry made on `date` next repeats: the same day of a later month, after today, so an old
 * entry doesn't bring a pile of past ones. A month without that day uses its last day.
 */
export function firstRepeat(date: ISODate, today: ISODate): ISODate {
  const day = Number(date.slice(8, 10));
  for (let month = shiftMonth(monthOf(date), 1); ; month = shiftMonth(month, 1)) {
    const next = `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`;
    if (next > today) return next;
  }
}

export function outgoingInMonth(items: readonly Recurring[], month: MonthKey) {
  const list = items.filter((r) => r.kind !== 'income' && monthOf(r.nextDate) === month);
  return { total: list.reduce((s, r) => s + r.amount, 0), count: list.length, items: list };
}

export function incomingInMonth(items: readonly Recurring[], month: MonthKey) {
  const list = items.filter((r) => r.kind === 'income' && monthOf(r.nextDate) === month);
  return { total: list.reduce((s, r) => s + r.amount, 0), items: list };
}

/** What goes out in the next 7 days, today and the start of a new month included, and then the rest of `month`. */
export function upcomingSplit(items: readonly Recurring[], today: string, month: MonthKey) {
  const horizon = addDays(today, 7);
  const bills = items.filter((r) => r.kind !== 'income').sort((a, b) => a.nextDate.localeCompare(b.nextDate));
  const soon = bills.filter((r) => r.nextDate <= horizon);
  // Bills and EMIs are listed individually; subscriptions of ₹1,000 or more are too, the rest
  // roll up into the Subscriptions row (canvas: ChatGPT Plus is listed, Netflix and others are not).
  const later = bills.filter(
    (r) =>
      r.nextDate > horizon &&
      monthOf(r.nextDate) === month &&
      (r.kind !== 'subscription' || r.amount >= LIST_SUBSCRIPTION_FROM),
  );
  return { soon, soonTotal: soon.reduce((s, r) => s + r.amount, 0), later };
}

export function subscriptions(items: readonly Recurring[]) {
  const list = items
    .filter((r) => r.kind === 'subscription')
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
  const monthly: Rupees = list.reduce((s, r) => s + r.amount, 0);
  return { list, monthly, yearly: monthly * 12, count: list.length };
}
