// FastAPI-backed repositories: the same exports and signatures as the mock ones in
// data/repositories/mock.ts, so the query hooks and every screen above them are unchanged.
import type {
  AIResponse,
  Account,
  Asset,
  Book,
  Budget,
  Category,
  CategoryBudget,
  Client,
  ClientBill,
  Device,
  GoalContribution,
  GroupExpense,
  ID,
  Liability,
  MonthHistory,
  MonthKey,
  Rupees,
  Settlement,
  SettlementMethod,
  Transaction,
  User,
} from '@/types/domain';
import { aiResponses as SUGGESTED_QUESTIONS } from '@/mock/seed';
import { PERSONAL_BOOK_ID } from '@/utils/books';
import { categoryKey, standardCategory } from '@/utils/categories';
import { shiftMonth } from '@/utils/dates';
import { netWorth } from '@/utils/netWorth';
import { sumShares, toPaise } from '@/utils/splits';
import {
  isLoanType,
  type CategoryPatch,
  type NewBill,
  type NewCategory,
  type NewClient,
  type NewHolding,
  type NewRecurring,
  type RecurringPatch,
} from '@/data/repositories/mock';
import { ApiError, api, endSession } from './client';
import {
  fromAccount,
  fromMe,
  istToday,
  localParts,
  toAccount,
  toAsset,
  toBook,
  toCategory,
  toClient,
  toClientBill,
  toGoal,
  toGroup,
  toGroupExpense,
  toLiability,
  toPerson,
  toRecurring,
  toSettlement,
  toTransaction,
  toUser,
  type AccountInput,
  type WireAccount,
  type WireAsset,
  type WireBook,
  type WireBudget,
  type WireCategory,
  type WireClient,
  type WireClientBill,
  type WireGoal,
  type WireGroup,
  type WireLiability,
  type WirePerson,
  type WireRecurring,
  type WireSettlement,
  type WireSplitExpense,
  type WireTransaction,
  type WireUser,
  toInstant,
} from './mappers';
import { tokens } from './tokens';

// ---------------------------------------------------------------- per-session state

let conversationId: string | null = null;
let recentSearches: string[] = [];
let failedLogins = { email: '', count: 0 };
const MAX_LOGIN_ATTEMPTS = 5; // backend: 5 wrong passwords for an email, then a 15-minute pause

/** Forget everything tied to the previous user. */
function resetSessionState(): void {
  conversationId = null;
  recentSearches = [];
  unanswered.clear();
}

async function meId(): Promise<string> {
  const cached = await tokens.userId();
  if (cached) return cached;
  const me = await api.get<WireUser>('/auth/me');
  await tokens.saveUserId(me.id);
  return me.id;
}

async function startSession(body: { access_token: string; refresh_token: string; user: WireUser }) {
  resetSessionState();
  await tokens.save(body.access_token, body.refresh_token);
  await tokens.saveUserId(body.user.id);
}

// ---------------------------------------------------------------- saving once

/** A version 4 UUID. It only has to be a new one each time, not hard to guess. */
function newId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const n = Math.floor(Math.random() * 16);
    return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });
}

/** How long after an unanswered save the same thing counts as another try, not as a second one. */
const RETRY_MS = 10 * 60_000;
const unanswered = new Map<string, { id: string; at: number }>();

/**
 * Saves something that must not count twice. When no answer comes (no connection, or a server that is still
 * waking up) it may have been saved all the same, so the next try is sent under the same id and the
 * server records it once. `body` must not hold the time of day, or no two tries would be alike.
 */
async function postOnce<T>(path: string, body: Record<string, unknown>, more: object = {}): Promise<T> {
  const key = `${path} ${JSON.stringify(body)}`;
  const last = unanswered.get(key);
  const id = last && Date.now() - last.at < RETRY_MS ? last.id : newId();
  unanswered.set(key, { id, at: Date.now() });
  try {
    const saved = await api.post<T>(path, { ...body, ...more, id });
    unanswered.delete(key);
    return saved;
  } catch (e) {
    const refused = e instanceof ApiError && e.code !== 'offline' && e.code !== 'failed';
    if (refused) unanswered.delete(key);
    throw e;
  }
}

// ---------------------------------------------------------------- reads

/**
 * Every category the user has or had: removed ones stay in the list, marked, because older entries
 * still show their names. Sign-up and creating a book add the starting ones on the server.
 */
async function fetchCategories(): Promise<Category[]> {
  const all = (await api.get<WireCategory[]>('/categories')).map(toCategory);
  const own = all.filter((c) => !c.shared);
  const owned = new Set(own.map((c) => categoryKey(c.name, c.kind)));
  // A shared category repeats one the user has. If they renamed or removed theirs, the shared twin
  // must not take its place, so it is only offered to someone with no categories of their own.
  const repeats = (c: Category) =>
    owned.has(categoryKey(c.name, c.kind)) || (own.length > 0 && !!standardCategory(c.name, c.kind));
  return [...own, ...all.filter((c) => c.shared).map((c) => (repeats(c) ? { ...c, removed: true } : c))];
}

async function fetchAccounts(): Promise<Account[]> {
  const today = istToday();
  const wire = await api.get<WireAccount[]>('/accounts?include_archived=true&limit=500');
  return wire.map((a) => toAccount(a, today));
}

const byId = (categories: Category[]) => new Map(categories.map((c) => [c.id, c]));

async function fetchTransactions(): Promise<Transaction[]> {
  const categories = byId(await fetchCategories());
  const page = 500;
  const all: WireTransaction[] = [];
  for (let offset = 0; ; offset += page) {
    const batch = await api.get<WireTransaction[]>(`/transactions?limit=${page}&offset=${offset}`);
    all.push(...batch);
    if (batch.length < page) break;
  }
  const txs = all.filter((t) => t.status === 'completed').map((t) => toTransaction(t, categories));
  if (!txs.some((t) => t.type === 'split')) return txs;
  // A group-expense payment shows which group it was for and what you paid for others
  const me = await meId();
  const expenses = new Map(
    (await api.get<WireSplitExpense[]>('/splits')).map((e) => [e.id, toGroupExpense(e, me)]),
  );
  const groups = new Map((await api.get<WireGroup[]>('/groups')).map((g) => [g.id, g.name]));
  return txs.map((t) => {
    const e = t.groupExpenseId ? expenses.get(t.groupExpenseId) : undefined;
    if (t.type !== 'split' || !e) return t;
    const ways = Object.values(e.shares).filter((v) => v > 0).length;
    return {
      ...t,
      groupId: e.groupId,
      lentAmount: toPaise(e.amount - (e.shares.me ?? 0)),
      detail: `${groups.get(e.groupId) ?? 'Group'} · you paid, split ${ways} ways`,
    };
  });
}

async function fetchBudgets(): Promise<Budget[]> {
  const wire = await api.get<WireBudget[]>('/budgets');
  const byMonth = new Map<MonthKey, CategoryBudget[]>();
  for (const b of wire) {
    if (!b.category_id || !b.month) continue; // the app budgets per category
    const list = byMonth.get(b.month) ?? [];
    list.push({
      categoryId: b.category_id,
      limit: Number(b.amount),
      rollover: b.rollover,
      warnAtPercent: b.warn_at_percent,
    });
    byMonth.set(b.month, list);
  }
  return [...byMonth].map(([month, categories]) => ({ month, categories }));
}

async function fetchAssets(): Promise<Asset[]> {
  return (await api.get<WireAsset[]>('/net-worth/assets')).map(toAsset);
}

async function fetchLiabilities(): Promise<Liability[]> {
  return (await api.get<WireLiability[]>('/net-worth/liabilities')).map(toLiability);
}

/**
 * Closed months for Reports and Budget: income, spending and per-category spending come from
 * the reports API. Net worth at each month end is rebuilt from today's net worth minus the
 * net flow of every later month (the API keeps no snapshots; assets/loans are taken as unchanged).
 */
async function fetchHistory(): Promise<MonthHistory[]> {
  const current = istToday().slice(0, 7);
  const months = [-5, -4, -3, -2, -1].map((d) => shiftMonth(current, d));
  const [snapshots, monthly, accounts, assets, liabilities, ...byCategory] = await Promise.all([
    api.get<{ month: string; net_worth: string }[]>('/net-worth/history'),
    api.get<{ trend: { month: string; income: string; spent: string; net: string }[] }>(
      `/reports/monthly?month=${current}&months=6`,
    ),
    fetchAccounts(),
    fetchAssets(),
    fetchLiabilities(),
    ...months.map((m) =>
      api.get<{ categories: { category_id: string | null; amount: string }[] }>(
        `/reports/categories?month=${m}`,
      ),
    ),
  ]);
  const trend = new Map(monthly.trend.map((p) => [p.month, p]));
  const recorded = new Map(snapshots.map((s) => [s.month, s.net_worth]));
  let worth = netWorth(accounts, assets, liabilities).net;
  const history: MonthHistory[] = [];
  // Walk back from the current month: each month's end = the following month's end - its flow
  for (let i = months.length - 1; i >= 0; i -= 1) {
    const later = i === months.length - 1 ? current : months[i + 1]!;
    worth -= Number(trend.get(later)?.net ?? 0);
    const month = months[i]!;
    const point = trend.get(month);
    history.unshift({
      month,
      income: Number(point?.income ?? 0),
      spent: Number(point?.spent ?? 0),
      byCategory: Object.fromEntries(
        (byCategory[i]?.categories ?? [])
          .filter((c) => c.category_id)
          .map((c) => [c.category_id as string, Number(c.amount)]),
      ),
      // A recorded month-end value when there is one; otherwise the estimate
      netWorth: Math.round(Number(recorded.get(month) ?? worth)),
    });
  }
  return history;
}

export const readRepo = {
  user: async (): Promise<User> => toUser(await api.get<WireUser>('/auth/me')),
  accounts: fetchAccounts,
  /** Closed books too: the Books screen lists them so they can be opened again. */
  books: async (): Promise<Book[]> =>
    (await api.get<WireBook[]>('/books?include_archived=true')).map(toBook),
  categories: fetchCategories,
  clients: async (): Promise<Client[]> => (await api.get<WireClient[]>('/clients')).map(toClient),
  transactions: fetchTransactions,
  budgets: fetchBudgets,
  people: async () => (await api.get<WirePerson[]>('/people')).map(toPerson),
  groups: async () => {
    const me = await meId();
    return (await api.get<WireGroup[]>('/groups')).map((g) => toGroup(g, me));
  },
  groupExpenses: async (): Promise<GroupExpense[]> => {
    const me = await meId();
    return (await api.get<WireSplitExpense[]>('/splits'))
      .filter((e) => e.group_id)
      .map((e) => toGroupExpense(e, me));
  },
  settlements: async (): Promise<Settlement[]> => {
    const me = await meId();
    return (await api.get<WireSettlement[]>('/settlements')).map((s) => toSettlement(s, me));
  },
  goals: async () => (await api.get<WireGoal[]>('/goals')).map(toGoal),
  recurring: async () =>
    (await api.get<WireRecurring[]>('/recurring'))
      .filter((r) => r.status === 'active')
      .map((r) => toRecurring(r, istToday())),
  assets: fetchAssets,
  liabilities: fetchLiabilities,
  history: fetchHistory,
  aiResponses: async (): Promise<AIResponse[]> =>
    SUGGESTED_QUESTIONS.map((r) => ({ id: r.id, question: r.question, answer: '', stats: [] })),
  devices: async (): Promise<Device[]> => [
    { id: 'this', name: 'This device', lastUsed: 'This device', current: true },
  ],
  recentSearches: async () => recentSearches,
};

// ---------------------------------------------------------------- transactions

export interface NewEntry {
  amount: Rupees;
  categoryId: ID;
  accountId: ID;
  date?: string;
  note?: string;
  title?: string;
  clientId?: ID;
}

function nowTime(): string {
  return localParts(new Date().toISOString()).time;
}

/** One entry as it is now, with the categories needed to read it and what it is changed to. */
async function readEntry(id: ID): Promise<{ entry: Transaction; categories: Map<ID, Category> }> {
  const [wire, list] = await Promise.all([
    api.get<WireTransaction>(`/transactions/${id}`),
    fetchCategories(),
  ]);
  const categories = byId(list);
  return { entry: toTransaction(wire, categories), categories };
}

function requireAmount(amount: Rupees) {
  if (!(amount > 0)) throw new ApiError('Enter an amount.', 'invalid');
}

async function addEntry(type: 'expense' | 'income', e: NewEntry): Promise<Transaction> {
  requireAmount(e.amount);
  // Everything is fetched before saving: once it is saved, nothing more can fail and make it look
  // as if it wasn't
  const [accounts, categories] = await Promise.all([fetchAccounts(), fetchCategories()]);
  // Users who signed up before every account started with Cash may have none: make it now
  // rather than refuse their first entry
  const validAccount =
    accounts.find((a) => a.id === e.accountId) ??
    accounts.filter((a) => !a.archived)[0] ??
    toAccount(
      await api.post<WireAccount>('/accounts', { name: 'Cash', type: 'cash', balance: '0', archived: false }),
      istToday(),
    );
  const category = categories.find((c) => c.id === e.categoryId);
  const date = e.date ?? istToday();
  return toTransaction(
    await postOnce<WireTransaction>(
      '/transactions',
      {
        account_id: validAccount.id,
        // One the server doesn't have (from an old copy on the phone) must not lose the entry
        category_id: category?.id ?? null,
        client_id: e.clientId ?? null,
        amount: String(e.amount),
        type,
        description: e.title?.trim() || category?.short || (type === 'income' ? 'Income' : 'Expense'),
        transaction_date: toInstant(date),
        notes: e.note ?? '',
      },
      { transaction_date: toInstant(date, nowTime()) },
    ),
    byId(categories),
  );
}

export const transactionsRepo = {
  addExpense: (e: NewEntry) => addEntry('expense', e),
  addIncome: (e: NewEntry) => addEntry('income', e),

  addTransfer: async (t: { amount: Rupees; fromId: ID; toId: ID; date?: string; note?: string }) => {
    requireAmount(t.amount);
    const accounts = await fetchAccounts();
    const live = accounts.filter((a) => !a.archived);
    const from = live.find((a) => a.id === t.fromId) ?? live[0];
    const to = live.find((a) => a.id === t.toId) ?? live.find((a) => a.id !== from?.id);
    if (!from || !to || from.id === to.id) {
      throw new ApiError('Transfers require at least two different accounts.', 'invalid');
    }
    const date = t.date ?? istToday();
    return toTransaction(
      await postOnce<WireTransaction>(
        '/transactions',
        {
          account_id: from.id,
          destination_account_id: to.id,
          amount: String(t.amount),
          type: 'transfer',
          description: `${from.name} → ${to.name}`,
          transaction_date: toInstant(date),
          notes: t.note ?? '',
        },
        { transaction_date: toInstant(date, nowTime()) },
      ),
      new Map(),
    );
  },

  update: async (id: ID, patch: Partial<Omit<Transaction, 'id'>>) => {
    const { entry: before, categories } = await readEntry(id);
    const body: Record<string, unknown> = {};
    if (patch.type !== undefined) body.type = patch.type;
    if (patch.amount !== undefined) body.amount = String(patch.amount);
    if (patch.title !== undefined) body.description = patch.title;
    // Given but empty means clear it
    if ('note' in patch) body.notes = patch.note ?? '';
    if ('categoryId' in patch) body.category_id = patch.categoryId || null;
    if ('clientId' in patch) body.client_id = patch.clientId || null;
    if (patch.accountId !== undefined) body.account_id = patch.accountId;
    if (patch.toAccountId !== undefined) body.destination_account_id = patch.toAccountId;
    if (patch.date !== undefined || patch.time !== undefined) {
      body.transaction_date = toInstant(patch.date ?? before.date, patch.time ?? before.time);
    }
    return toTransaction(await api.patch<WireTransaction>(`/transactions/${id}`, body), categories);
  },

  remove: async (id: ID) => {
    const { entry } = await readEntry(id);
    await api.del(`/transactions/${id}`);
    return entry;
  },

  /** Undo for delete and for a just-saved entry: records it again (with a new id). */
  restore: async (t: Transaction) => {
    const categories = byId(await fetchCategories());
    return toTransaction(
      await postOnce<WireTransaction>('/transactions', {
        account_id: t.accountId,
        destination_account_id: t.type === 'transfer' ? t.toAccountId : null,
        category_id: t.type === 'transfer' ? null : (t.categoryId ?? null),
        client_id: t.clientId ?? null,
        amount: String(t.amount),
        type: t.type === 'split' ? 'expense' : t.type,
        description: t.title,
        transaction_date: toInstant(t.date, t.time),
        notes: t.note ?? '',
      }),
      categories,
    );
  },

  addRecentSearch: async (q: string) => {
    const term = q.trim();
    if (term) recentSearches = [term, ...recentSearches.filter((x) => x !== term)].slice(0, 6);
    return recentSearches;
  },
};

// ---------------------------------------------------------------- accounts

export const accountsRepo = {
  upsert: async (a: AccountInput): Promise<Account> => {
    if (!a.name.trim()) throw new ApiError('Give the account a name.', 'invalid');
    const body = fromAccount(a);
    const wire = a.id
      ? await api.patch<WireAccount>(`/accounts/${a.id}`, body)
      : await api.post<WireAccount>('/accounts', body);
    return toAccount(wire, istToday());
  },
  archive: async (id: ID) => {
    await api.post(`/accounts/${id}/archive`);
    return id;
  },
  restore: async (id: ID): Promise<Account> =>
    toAccount(await api.patch<WireAccount>(`/accounts/${id}`, { archived: false }), istToday()),
};

// ---------------------------------------------------------------- books

export const booksRepo = {
  /** The server adds the cash account and the starting categories with the book. */
  create: async (name: string): Promise<Book> => {
    if (!name.trim()) throw new ApiError('Give the book a name.', 'invalid');
    return toBook(await api.post<WireBook>('/books', { name: name.trim() }));
  },
  rename: async (id: ID, name: string): Promise<Book> => {
    if (!name.trim()) throw new ApiError('Give the book a name.', 'invalid');
    return toBook(await api.patch<WireBook>(`/books/${id}`, { name: name.trim() }));
  },
  /** Closing hides a book with its accounts and entries; opening brings all of it back. */
  setClosed: async (id: ID, closed: boolean): Promise<Book> =>
    toBook(await api.patch<WireBook>(`/books/${id}`, { archived: closed })),
};

// ---------------------------------------------------------------- categories

export const categoriesRepo = {
  /** Adding a name that was removed earlier brings that category back, entries and all. */
  create: async (c: NewCategory): Promise<Category> => {
    if (!c.name.trim()) throw new ApiError('Give the category a name.', 'invalid');
    return toCategory(
      await api.post<WireCategory>('/categories', {
        name: c.name.trim(),
        category_type: c.kind,
        icon: c.icon,
        // Always sent: without it the server takes this for an older version of the app
        book_id: c.bookId === PERSONAL_BOOK_ID ? null : c.bookId,
      }),
    );
  },
  update: async (id: ID, patch: CategoryPatch): Promise<Category> => {
    if (patch.name !== undefined && !patch.name.trim()) {
      throw new ApiError('Give the category a name.', 'invalid');
    }
    return toCategory(
      await api.patch<WireCategory>(`/categories/${id}`, { name: patch.name?.trim(), icon: patch.icon }),
    );
  },
  setRemoved: async (id: ID, removed: boolean): Promise<Category> =>
    toCategory(await api.patch<WireCategory>(`/categories/${id}`, { is_active: !removed })),
};

// ---------------------------------------------------------------- clients

function clientBody(c: NewClient) {
  if (!c.name.trim()) throw new ApiError('Give the client a name.', 'invalid');
  return { name: c.name.trim(), book_id: c.bookId === PERSONAL_BOOK_ID ? null : c.bookId };
}

function billBody(b: NewBill) {
  if (!b.title.trim()) throw new ApiError('Say what the bill is for.', 'invalid');
  requireAmount(b.amount);
  return { title: b.title.trim(), amount: String(b.amount), bill_date: b.date };
}

export const clientsRepo = {
  create: async (c: NewClient): Promise<Client> =>
    toClient(await postOnce<WireClient>('/clients', clientBody(c))),
  update: async (id: ID, c: NewClient): Promise<Client> =>
    toClient(await api.patch<WireClient>(`/clients/${id}`, clientBody(c))),
  setRemoved: async (id: ID, removed: boolean): Promise<Client> =>
    toClient(await api.patch<WireClient>(`/clients/${id}`, { archived: removed })),
  addBill: async (clientId: ID, b: NewBill): Promise<ClientBill> =>
    toClientBill(await postOnce<WireClientBill>(`/clients/${clientId}/bills`, billBody(b))),
  updateBill: async (clientId: ID, id: ID, b: NewBill): Promise<ClientBill> =>
    toClientBill(await api.patch<WireClientBill>(`/clients/${clientId}/bills/${id}`, billBody(b))),
  removeBill: async (clientId: ID, id: ID): Promise<ID> => {
    await api.del(`/clients/${clientId}/bills/${id}`);
    return id;
  },
};

// ---------------------------------------------------------------- budget

async function budgetsFor(month: MonthKey): Promise<WireBudget[]> {
  return (await api.get<WireBudget[]>(`/budgets?month=${month}`)).filter((b) => b.category_id);
}

async function saveCategoryBudget(month: MonthKey, c: CategoryBudget, existing: WireBudget[]) {
  if (!(c.limit > 0)) throw new ApiError('Set a limit above ₹0.', 'invalid');
  const current = existing.find((b) => b.category_id === c.categoryId);
  const fields = { amount: String(c.limit), warn_at_percent: c.warnAtPercent, rollover: c.rollover };
  if (current) await api.patch(`/budgets/${current.id}`, fields);
  else await api.post('/budgets/category', { ...fields, category_id: c.categoryId, month });
}

export const budgetRepo = {
  setCategory: async (month: MonthKey, c: CategoryBudget) => {
    await saveCategoryBudget(month, c, await budgetsFor(month));
    return c;
  },
  removeCategory: async (month: MonthKey, categoryId: ID) => {
    const current = (await budgetsFor(month)).find((b) => b.category_id === categoryId);
    if (current) await api.del(`/budgets/${current.id}`);
    return categoryId;
  },
  replace: async (month: MonthKey, categories: CategoryBudget[]) => {
    const existing = await budgetsFor(month);
    for (const c of categories) await saveCategoryBudget(month, c, existing);
    const keep = new Set(categories.map((c) => c.categoryId));
    for (const b of existing) if (!keep.has(b.category_id!)) await api.del(`/budgets/${b.id}`);
    return categories;
  },
};

// ---------------------------------------------------------------- splits

export interface NewGroupExpense {
  groupId: ID;
  title: string;
  amount: Rupees;
  paidBy: ID;
  method: 'equal' | 'exact' | 'percent' | 'shares' | 'itemwise';
  shares: Record<ID, Rupees>;
  accountId?: ID;
  /** Your expense that this is the group side of: its entry goes, and this payment takes its place. */
  replacesId?: ID;
}

async function addMember(groupId: ID, email: string): Promise<ID> {
  if (!email.includes('@')) throw new ApiError(`“${email.trim()}” isn’t an email address.`, 'invalid');
  try {
    await api.post(`/groups/${groupId}/members`, { email: email.trim() });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not_found')
      throw new ApiError(`${email.trim()} doesn’t have a DHAN account yet.`, 'invalid');
    // Someone listed twice, or your own email: they are in the group, which is what was asked
    if (!(e instanceof ApiError && /already a member/i.test(e.message))) throw e;
  }
  return groupId;
}

export const splitsRepo = {
  addExpense: async (e: NewGroupExpense): Promise<GroupExpense> => {
    if (!(e.amount > 0)) throw new ApiError('Enter an amount.', 'invalid');
    if (sumShares(e.shares) !== toPaise(e.amount))
      throw new ApiError('Shares must add up to the total.', 'invalid');
    const me = await meId();
    const members = Object.keys(e.shares).filter((id) => (e.shares[id] ?? 0) > 0);
    // The app already worked out each share in rupees; send them as exact amounts so the
    // server stores exactly what the user saw
    const wire = await postOnce<WireSplitExpense>('/splits', {
      group_id: e.groupId,
      title: e.title.trim(),
      amount: String(e.amount),
      paid_by_id: fromMe(e.paidBy, me),
      split_type: 'exact',
      display_method: e.method,
      member_ids: members.map((id) => fromMe(id, me)),
      exact: Object.fromEntries(members.map((id) => [fromMe(id, me), String(e.shares[id])])),
      // Paid by you from an account: the server moves its balance (not counted as spending)
      account_id: e.paidBy === 'me' && e.accountId ? e.accountId : null,
      replaces_transaction_id: e.replacesId ?? null,
    });
    return toGroupExpense(wire, me);
  },
  removeExpense: async (id: ID) => {
    await api.del(`/splits/${id}`);
    return id;
  },
  settle: async (p: {
    withId: ID;
    amount: Rupees;
    method: SettlementMethod;
    direction: 'pay' | 'receive';
  }) => {
    if (!(p.amount > 0)) throw new ApiError('Enter an amount.', 'invalid');
    const me = await meId();
    const wire = await api.post<WireSettlement>('/settlements', {
      payee_id: fromMe(p.withId, me),
      amount: String(p.amount),
      method: p.method,
      direction: p.direction === 'pay' ? 'paid' : 'received',
    });
    return toSettlement(wire, me);
  },
  createGroup: async (g: { name: string; memberEmails: string[] }): Promise<ID> => {
    if (!g.name.trim()) throw new ApiError('Give the group a name.', 'invalid');
    const group = await api.post<WireGroup>('/groups', { name: g.name.trim() });
    const emails = new Set(g.memberEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
    try {
      for (const email of emails) await addMember(group.id, email);
    } catch (e) {
      // The form stays open to be corrected and sent again: a half-made group must not stay behind
      await api.del(`/groups/${group.id}`).catch(() => undefined);
      throw e;
    }
    return group.id;
  },
  addMember,
  undoSettlement: async (id: ID) => {
    await api.del(`/settlements/${id}`);
    return id;
  },
};

// ---------------------------------------------------------------- recurring

export const recurringRepo = {
  create: async (r: NewRecurring): Promise<ID> => {
    if (!r.name.trim()) throw new ApiError('Give it a name.', 'invalid');
    if (!(r.amount > 0)) throw new ApiError('Enter an amount.', 'invalid');
    const created = await api.post<WireRecurring>('/recurring', {
      title: r.name.trim(),
      kind: r.kind,
      amount: String(r.amount),
      account_id: r.accountId,
      frequency: 'monthly',
      next_due_date: r.nextDate,
      ...(r.day ? { anchor_day: r.day } : {}),
      ...(r.categoryId ? { category_id: r.categoryId } : {}),
      ...(r.note ? { notes: r.note } : {}),
      auto_pay: !!r.auto,
    });
    return created.id;
  },
  update: async (id: ID, patch: RecurringPatch): Promise<void> => {
    if (patch.name !== undefined && !patch.name.trim()) throw new ApiError('Give it a name.', 'invalid');
    if (patch.amount !== undefined && !(patch.amount > 0)) throw new ApiError('Enter an amount.', 'invalid');
    await api.patch<WireRecurring>(`/recurring/${id}`, {
      ...(patch.name !== undefined ? { title: patch.name.trim() } : {}),
      ...(patch.amount !== undefined ? { amount: String(patch.amount) } : {}),
      ...(patch.nextDate !== undefined ? { next_due_date: patch.nextDate } : {}),
      ...(patch.day !== undefined ? { anchor_day: patch.day } : {}),
    });
  },
  remove: async (id: ID): Promise<void> => {
    await api.del(`/recurring/${id}`);
  },
  bookDue: async (): Promise<number> => {
    let booked = 0;
    // Each call adds at most one month of each, so a phone unused for months catches up
    for (let i = 0; i < 24; i += 1) {
      const run = await api.post<{ executed_count: number }>('/recurring/process-due', {});
      booked += run.executed_count;
      if (run.executed_count === 0) break;
    }
    return booked;
  },
};

// ---------------------------------------------------------------- net worth

export const netWorthRepo = {
  add: async (h: NewHolding): Promise<ID> => {
    if (!h.name.trim()) throw new ApiError('Give it a name.', 'invalid');
    if (!(h.value > 0)) throw new ApiError('Enter an amount.', 'invalid');
    const amount = String(h.value);
    const created = isLoanType(h.type)
      ? await api.post<{ id: ID }>('/net-worth/liabilities', {
          name: h.name.trim(),
          liability_type: h.type,
          total_amount: amount,
          remaining_amount: amount,
        })
      : await api.post<{ id: ID }>('/net-worth/assets', {
          name: h.name.trim(),
          asset_type: h.type,
          current_value: amount,
        });
    return created.id;
  },
};

// ---------------------------------------------------------------- goals

export const goalsRepo = {
  create: async (g: { name: string; target: Rupees; targetDate: string; icon: string }): Promise<ID> => {
    if (!g.name.trim()) throw new ApiError('Give the goal a name.', 'invalid');
    if (!(g.target > 0)) throw new ApiError('Set a target above ₹0.', 'invalid');
    const goal = await api.post<WireGoal>('/goals', {
      name: g.name.trim(),
      target_amount: String(g.target),
      target_date: g.targetDate,
      icon: g.icon,
    });
    return goal.id;
  },
  addContribution: async (goalId: ID, amount: Rupees, accountId: ID): Promise<GoalContribution> => {
    if (!(amount > 0)) throw new ApiError('Enter an amount.', 'invalid');
    const goal = toGoal(
      await api.post<WireGoal>(`/goals/${goalId}/contributions`, {
        amount: String(amount),
        account_id: accountId || null,
        date: istToday(),
      }),
    );
    // Newest first; the one just added is the newest of today's
    return goal.contributions[0]!;
  },
  removeContribution: async (goalId: ID, contributionId: ID) => {
    await api.del(`/goals/${goalId}/contributions/${contributionId}`);
    return contributionId;
  },
};

// ---------------------------------------------------------------- profile

export const profileRepo = {
  update: async (patch: Partial<Pick<User, 'name' | 'email' | 'phone'>>): Promise<User> => {
    const current = toUser(await api.get<WireUser>('/auth/me'));
    if (patch.email !== undefined && patch.email.trim().toLowerCase() !== current.email) {
      throw new ApiError(
        'Your email can’t be changed here. Contact support to move your account.',
        'invalid',
      );
    }
    if (patch.name === undefined || patch.name.trim() === current.name)
      return { ...current, phone: patch.phone ?? '' };
    return toUser(await api.patch<WireUser>('/auth/me', { name: patch.name.trim() }));
  },
};

// ---------------------------------------------------------------- AI

export const aiRepo = {
  /** Asks DHAN AI; the answer is computed by the server from this user's own data. */
  ask: async (question: string): Promise<{ answer: string; stats: { label: string; value: string }[] }> => {
    conversationId ??= (await api.post<{ id: string }>('/ai/conversations', {})).id;
    const exchange = await api.post<{
      assistant_message: { content: string; stats: { label: string; value: string }[] };
    }>(`/ai/conversations/${conversationId}/messages`, { content: question });
    return { answer: exchange.assistant_message.content, stats: exchange.assistant_message.stats };
  },
};

// ---------------------------------------------------------------- auth

export const MOCK_PASSWORD = '';

export const authRepo = {
  signIn: async (email: string, password: string) => {
    try {
      const body = await api.post<{ access_token: string; refresh_token: string; user: WireUser }>(
        '/auth/login',
        { email: email.trim(), password },
        { auth: false },
      );
      failedLogins = { email: '', count: 0 };
      await startSession(body);
      return { email: body.user.email };
    } catch (e) {
      // The Log in screen reads a number as "attempts left" and shows its banner
      const who = email.trim().toLowerCase();
      if (e instanceof ApiError && e.status === 401) {
        failedLogins = { email: who, count: failedLogins.email === who ? failedLogins.count + 1 : 1 };
        const left = Math.max(0, MAX_LOGIN_ATTEMPTS - failedLogins.count);
        throw new ApiError(String(left), 'invalid', 401);
      }
      if (e instanceof ApiError && e.code === 'limited') {
        // Paused: once it answers again, all the attempts are there again
        failedLogins = { email: '', count: 0 };
        throw new ApiError('0', 'limited', 429);
      }
      throw e;
    }
  },
  signUp: async (name: string, email: string, password: string) => {
    if (!name.trim()) throw new ApiError('Enter your name.', 'invalid');
    if (password.length < 8) throw new ApiError('Use at least 8 characters.', 'invalid');
    const body = await api.post<{ access_token: string; refresh_token: string; user: WireUser }>(
      '/auth/register',
      { name: name.trim(), email: email.trim(), password },
      { auth: false },
    );
    await startSession(body);
    return toUser(body.user);
  },
  requestReset: async (email: string): Promise<{ email: string }> => {
    if (!email.includes('@')) throw new ApiError('Enter a valid email address.', 'invalid');
    await api.post('/auth/forgot-password', { email: email.trim() }, { auth: false });
    return { email };
  },
  /** Sets a new password with the code from the reset email. */
  confirmReset: async (code: string, password: string): Promise<void> => {
    if (password.length < 8) throw new ApiError('Use at least 8 characters.', 'invalid');
    await api.post('/auth/reset-password', { token: code.trim(), new_password: password }, { auth: false });
  },
  /**
   * Forgets the session on this device, then ends it on the server. In that order: with no
   * connection the server would keep the user waiting, still signed in.
   */
  signOut: async () => {
    const [access, refresh] = [await tokens.access(), await tokens.refresh()];
    await tokens.clear();
    resetSessionState();
    if (refresh) void endSession(access, refresh).catch(() => undefined);
  },
  /** Erases the account and all its data on the server, then forgets it on this device. */
  deleteAccount: async (password: string): Promise<void> => {
    if (!password) throw new ApiError('Enter your password to confirm.', 'invalid');
    await api.post('/auth/me/delete', { password });
    await tokens.clear();
    resetSessionState();
  },
  resetAttempts: () => {
    failedLogins = { email: '', count: 0 };
  },
};
