// Split maths (spec §6 invariants: owed ₹5,700, owe ₹1,000, net ₹4,700).
import type { GroupExpense, ID, Rupees, Settlement, SplitMethod } from '@/types/domain';

export interface SplitItem {
  id: ID;
  title: string;
  amount: Rupees;
  memberIds: ID[];
}

export interface SplitInput {
  amount: Rupees;
  memberIds: readonly ID[];
  /** equal: who is included */
  included?: Record<ID, boolean>;
  /** exact: rupees per member */
  exact?: Record<ID, Rupees>;
  /** percent: 0–100 per member */
  percent?: Record<ID, number>;
  /** shares: share count per member */
  shares?: Record<ID, number>;
  /** item-wise: each item split evenly between its members */
  items?: SplitItem[];
}

/** Splits a whole number of units; any remainder goes to the first members so totals match. */
function evenly(amount: number, ids: readonly ID[]): Record<ID, number> {
  const out: Record<ID, number> = {};
  if (ids.length === 0) return out;
  const base = Math.floor(amount / ids.length);
  let rem = amount - base * ids.length;
  for (const id of ids) {
    out[id] = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
  }
  return out;
}

/** Proportional split of whole units by weights, remainder to the largest weight. */
function byWeights(amount: number, weights: Record<ID, number>, ids: readonly ID[]): Record<ID, number> {
  const total = ids.reduce((s, id) => s + (weights[id] ?? 0), 0);
  const out: Record<ID, number> = {};
  if (total <= 0) {
    for (const id of ids) out[id] = 0;
    return out;
  }
  let assigned = 0;
  let largest: ID | undefined;
  for (const id of ids) {
    const w = weights[id] ?? 0;
    const v = Math.floor((amount * w) / total);
    out[id] = v;
    assigned += v;
    if (largest === undefined || w > (weights[largest] ?? 0)) largest = id;
  }
  if (largest !== undefined) out[largest] = (out[largest] ?? 0) + (amount - assigned);
  return out;
}

/** Rupees as they are stored, to the paisa: adding up 0.1s must not leave a crumb behind. */
export const toPaise = (rupees: Rupees): Rupees => Math.round(rupees * 100) / 100;

/** Whole rupees when the total is whole; when it has paise the shares do too, or they can't add up. */
export function computeShares(method: SplitMethod, input: SplitInput): Record<ID, Rupees> {
  const ids = input.memberIds;
  const perRupee = Number.isInteger(input.amount) ? 1 : 100;
  const total = Math.round(input.amount * perRupee);
  const inRupees = (units: Record<ID, number>): Record<ID, Rupees> =>
    Object.fromEntries(ids.map((id) => [id, (units[id] ?? 0) / perRupee]));
  switch (method) {
    case 'equal':
      return inRupees(
        evenly(
          total,
          ids.filter((id) => input.included?.[id] ?? true),
        ),
      );
    case 'exact':
      return Object.fromEntries(ids.map((id) => [id, Math.max(0, toPaise(input.exact?.[id] ?? 0))]));
    case 'percent': {
      const percent = input.percent ?? {};
      // Rounding each one alone can miss the total by a rupee (33, 33 and 34% of ₹50)
      if (toPaise(ids.reduce((s, id) => s + (percent[id] ?? 0), 0)) === 100)
        return inRupees(byWeights(total, percent, ids));
      return inRupees(
        Object.fromEntries(ids.map((id) => [id, Math.round((total * (percent[id] ?? 0)) / 100)])),
      );
    }
    case 'shares':
      return inRupees(byWeights(total, input.shares ?? {}, ids));
    case 'itemwise': {
      const units: Record<ID, number> = {};
      for (const item of input.items ?? []) {
        const part = evenly(Math.round(item.amount * perRupee), item.memberIds);
        for (const [id, v] of Object.entries(part)) units[id] = (units[id] ?? 0) + v;
      }
      return inRupees(units);
    }
  }
}

export function sumShares(shares: Record<ID, Rupees>): Rupees {
  return toPaise(Object.values(shares).reduce((s, v) => s + v, 0));
}

/** Everyone's percentage before any is typed: the same for all, adding up to 100. */
export const evenPercents = (ids: readonly ID[]): Record<ID, number> => evenly(100, ids);

/**
 * Pairwise balance between `me` and each other person.
 * Positive = they owe you; negative = you owe them.
 */
export function pairwiseBalances(expenses: readonly GroupExpense[], me: ID): Record<ID, Rupees> {
  const out: Record<ID, Rupees> = {};
  for (const e of expenses) {
    if (e.paidBy === me) {
      for (const [id, share] of Object.entries(e.shares)) {
        if (id !== me && share > 0) out[id] = (out[id] ?? 0) + share;
      }
    } else {
      const mine = e.shares[me] ?? 0;
      if (mine > 0) out[e.paidBy] = (out[e.paidBy] ?? 0) - mine;
    }
  }
  return out;
}

export function applySettlements(
  balances: Record<ID, Rupees>,
  settlements: readonly Settlement[],
  me: ID,
): Record<ID, Rupees> {
  const out = { ...balances };
  for (const s of settlements) {
    if (s.fromId === me) out[s.toId] = (out[s.toId] ?? 0) + s.amount;
    else if (s.toId === me) out[s.fromId] = (out[s.fromId] ?? 0) - s.amount;
  }
  return out;
}

export interface Position {
  byPerson: Record<ID, Rupees>;
  owed: Rupees;
  owe: Rupees;
  net: Rupees;
}

export function position(balances: Record<ID, Rupees>): Position {
  const byPerson = Object.fromEntries(Object.entries(balances).map(([id, v]) => [id, toPaise(v)]));
  let owed = 0;
  let owe = 0;
  for (const v of Object.values(byPerson)) {
    if (v > 0) owed += v;
    else owe += -v;
  }
  return { byPerson, owed: toPaise(owed), owe: toPaise(owe), net: toPaise(owed - owe) };
}

/** Overall position across every group, after recorded settlements. */
export function overallPosition(
  expenses: readonly GroupExpense[],
  settlements: readonly Settlement[],
  me: ID,
): Position {
  return position(applySettlements(pairwiseBalances(expenses, me), settlements, me));
}

/**
 * Position inside one group. People settle everything between them, not one group's part of it, so a
 * payment clears their oldest groups first: what is still open sits in the newest ones.
 */
export function groupPosition(
  expenses: readonly GroupExpense[],
  groupId: ID,
  me: ID,
  settlements: readonly Settlement[] = [],
): Position {
  const oldestFirst = [...expenses].sort((a, b) => a.date.localeCompare(b.date));
  const groupIds = [...new Set(oldestFirst.map((e) => e.groupId))];
  const byGroup = new Map(
    groupIds.map((id) => [
      id,
      pairwiseBalances(
        expenses.filter((e) => e.groupId === id),
        me,
      ),
    ]),
  );
  const settled = applySettlements({}, settlements, me);
  const here = { ...byGroup.get(groupId) };
  for (const person of Object.keys(here)) {
    const paid = settled[person];
    if (paid === undefined) continue;
    const inEach = groupIds.map((id) => ({ id, balance: byGroup.get(id)?.[person] ?? 0 }));
    let left = toPaise(inEach.reduce((s, g) => s + g.balance, paid));
    here[person] = 0;
    for (const g of inEach.reverse()) {
      if (Math.sign(g.balance) !== Math.sign(left)) continue;
      const part = left > 0 ? Math.min(left, g.balance) : Math.max(left, g.balance);
      if (g.id === groupId) here[person] = part;
      left = toPaise(left - part);
    }
  }
  return position(here);
}

/** "you lent ₹9,000" / "you borrowed ₹600" for one group expense. */
export function myShareOf(e: GroupExpense, me: ID): { kind: 'lent' | 'borrowed' | 'none'; amount: Rupees } {
  const mine = e.shares[me] ?? 0;
  if (e.paidBy === me) return { kind: 'lent', amount: toPaise(e.amount - mine) };
  if (mine > 0) return { kind: 'borrowed', amount: mine };
  return { kind: 'none', amount: 0 };
}
