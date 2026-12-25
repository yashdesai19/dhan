// What Notifications lists: worked out from the data the app already has, so it always agrees with
// the screens it leads to.
import type {
  AppNotification,
  Budget,
  Category,
  Group,
  GroupExpense,
  ID,
  ISODate,
  Person,
  Recurring,
  Settlement,
  Transaction,
} from '@/types/domain';
import { monthBudget } from './budget';
import { addDays, dayMonth, daysBetween, dateLabel, monthOf, relativeDay } from './dates';
import { inr, inrExact } from './format';

/** Bills show from this many days before. */
export const REMIND_DAYS = 3;
/** How long a new shared expense or payment stays listed. */
const SPLIT_DAYS = 7;

export interface NotificationData {
  today: ISODate;
  recurring: readonly Recurring[];
  accounts: readonly { id: ID; name: string }[];
  budgets: readonly Budget[];
  /** Personal entries only: a budget doesn't cover business money. */
  transactions: readonly Transaction[];
  categories: readonly Category[];
  groups: readonly Group[];
  groupExpenses: readonly GroupExpense[];
  settlements: readonly Settlement[];
  people: readonly Person[];
}

function bills({ today, recurring, accounts }: NotificationData): AppNotification[] {
  return recurring
    .filter((r) => r.kind !== 'income' && r.nextDate <= addDays(today, REMIND_DAYS))
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate))
    .map((r) => {
      const days = daysBetween(today, r.nextDate);
      const from = accounts.find((a) => a.id === r.accountId)?.name;
      return {
        id: `due-${r.id}-${r.nextDate}`,
        kind: 'bills',
        icon: 'calendar',
        tone: days <= 1 ? 'warn' : 'neutral',
        title:
          days < 0 ? `${r.name} was due` : `${r.name} due ${relativeDay(r.nextDate, today).toLowerCase()}`,
        body: `${inr(r.amount)}${from ? ` from ${from}` : ''}.`,
        at: dayMonth(r.nextDate),
        section: 'today',
        unread: true,
        route: '/recurring',
      };
    });
}

function budgets({ today, budgets: all, transactions, categories }: NotificationData): AppNotification[] {
  const month = monthOf(today);
  const status = monthBudget(all, transactions, month, today);
  return (status?.categories ?? [])
    .filter((c) => c.tone !== 'ok')
    .map((c) => {
      const name = categories.find((x) => x.id === c.categoryId)?.short ?? 'A category';
      const over = c.tone === 'over';
      return {
        id: `budget-${month}-${c.categoryId}-${c.tone}`,
        kind: 'budget',
        icon: 'alert',
        tone: 'warn',
        title: over ? `${name} is over its budget` : `${name} is at ${c.pct}% of its budget`,
        body: over
          ? `${inrExact(-c.left)} more than the ${inr(c.limit)} you set for this month.`
          : `${c.left > 0 ? inr(c.left) : 'Nothing'} left for the rest of the month.`,
        at: 'This month',
        section: 'today',
        unread: true,
        route: `/budget/${c.categoryId}`,
      };
    });
}

/** What the others in your groups did lately: what you do yourself is no news. */
function splits(d: NotificationData): AppNotification[] {
  const recent = (date: ISODate) => date > addDays(d.today, -SPLIT_DAYS) && date <= d.today;
  const name = (id: ID) => d.people.find((p) => p.id === id)?.name ?? 'Someone';
  const when = (date: ISODate) => ({
    at: dateLabel(date, d.today),
    section: date === d.today ? ('today' as const) : ('earlier' as const),
  });
  const shared = d.groupExpenses
    .filter((e) => e.paidBy !== 'me' && (e.shares.me ?? 0) > 0 && recent(e.date))
    .map<AppNotification & { date: ISODate }>((e) => {
      const group = d.groups.find((g) => g.id === e.groupId)?.name;
      return {
        id: `split-${e.id}`,
        kind: 'splits',
        icon: 'users',
        tone: 'primary',
        title: `${name(e.paidBy)} paid for ${e.title}`,
        body: `${group ? `${group} · ` : ''}your share is ${inrExact(e.shares.me ?? 0)}.`,
        ...when(e.date),
        unread: true,
        route: `/splits/${e.groupId}`,
        date: e.date,
      };
    });
  const paid = d.settlements
    .filter((s) => s.toId === 'me' && recent(s.date))
    .map<AppNotification & { date: ISODate }>((s) => ({
      id: `paid-${s.id}`,
      kind: 'splits',
      icon: 'coin',
      tone: 'primary',
      title: `${name(s.fromId)} paid you back`,
      body: `${inrExact(s.amount)} settled.`,
      ...when(s.date),
      unread: true,
      route: '/splits',
      date: s.date,
    }));
  return [...shared, ...paid].sort((a, b) => b.date.localeCompare(a.date)).map(({ date: _, ...n }) => n);
}

export function buildNotifications(data: NotificationData): AppNotification[] {
  return [...bills(data), ...budgets(data), ...splits(data)];
}
