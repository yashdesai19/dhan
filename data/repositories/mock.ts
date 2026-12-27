// Mock repositories (spec §13, step 2): the in-memory demo data used by tests and when no API
// address is configured. data/api/repositories.ts implements the same exports against FastAPI;
// data/repositories/index.ts picks one. Screens only use the hooks in data/queries.
import type { IconName } from '@/components/icons/paths';
import { nextDueDate, type AccountInput } from '@/data/api/mappers';
import { db, type DbState } from '@/mock/db';
import { today } from '@/mock/clock';
import type {
  Account,
  Asset,
  Book,
  Budget,
  Category,
  CategoryBudget,
  CategoryKind,
  Client,
  ClientBill,
  Goal,
  GoalContribution,
  GroupExpense,
  ID,
  Liability,
  MonthKey,
  Recurring,
  Rupees,
  Settlement,
  SettlementMethod,
  SplitMethod,
  Transaction,
  User,
} from '@/types/domain';
import { BUSINESS_CATEGORIES, PERSONAL_BOOK_ID, bookOf, shortLabel } from '@/utils/categories';
import { sumShares, toPaise } from '@/utils/splits';
import { applyEffects, balanceEffects } from '@/utils/summary';
import { MockError, simulate } from './simulate';

export { MockError } from './simulate';
export type { AccountInput } from '@/data/api/mappers';

const read = <K extends keyof DbState>(key: K) => simulate(() => db.get()[key]);

/** Accounts of closed books. Like the server, reads leave their entries out until they reopen. */
function closedAccountIds(s: Readonly<DbState>): Set<ID> {
  const closed = new Set(s.books.filter((b) => b.closed).map((b) => b.id));
  return new Set(s.accounts.filter((a) => a.bookId && closed.has(a.bookId)).map((a) => a.id));
}

/** A client with what they have paid, into closed books too, worked out as on the server. */
function withReceived(c: DbState['clients'][number]): Client {
  const paid = db.get().transactions.filter((t) => t.type === 'income' && t.clientId === c.id);
  return { ...c, received: toPaise(paid.reduce((s, t) => s + t.amount, 0)) };
}

// ---------------------------------------------------------------- reads

export const readRepo = {
  user: () => read('user'),
  accounts: () =>
    simulate(() => {
      const s = db.get();
      const closed = closedAccountIds(s);
      return s.accounts.map((a) => (closed.has(a.id) ? { ...a, archived: true, inClosedBook: true } : a));
    }),
  books: () => read('books'),
  categories: () => read('categories'),
  clients: () => simulate(() => db.get().clients.map(withReceived)),
  transactions: () =>
    simulate(() => {
      const s = db.get();
      const closed = closedAccountIds(s);
      // A transfer stays while either end is open: it still explains that account's balance
      return s.transactions.filter(
        (t) => !t.accountId || !closed.has(t.accountId) || (!!t.toAccountId && !closed.has(t.toAccountId)),
      );
    }),
  budgets: () => read('budgets'),
  people: () => read('people'),
  groups: () => read('groups'),
  groupExpenses: () => read('groupExpenses'),
  settlements: () => read('settlements'),
  goals: () => read('goals'),
  recurring: () =>
    simulate(() => {
      const s = db.get();
      const closed = closedAccountIds(s);
      return s.recurring.filter((r) => !closed.has(r.accountId));
    }),
  assets: () => read('assets'),
  liabilities: () => read('liabilities'),
  history: () => simulate(() => db.get().history, { readsReports: true }),
  aiResponses: () => read('aiResponses'),
  devices: () => read('devices'),
  recentSearches: () => read('recentSearches'),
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
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function insertTx(t: Transaction): Transaction {
  db.update((s) => ({
    ...s,
    transactions: [t, ...s.transactions],
    accounts: applyEffects(s.accounts, balanceEffects(t)),
  }));
  return t;
}

function removeTx(id: ID): Transaction {
  const t = db.get().transactions.find((x) => x.id === id);
  if (!t) throw new MockError('That transaction no longer exists.', 'not_found');
  db.update((s) => ({
    ...s,
    transactions: s.transactions.filter((x) => x.id !== id),
    accounts: applyEffects(s.accounts, balanceEffects(t), -1),
  }));
  return t;
}

export const transactionsRepo = {
  addExpense: (e: NewEntry) =>
    simulate(() => {
      if (!(e.amount > 0)) throw new MockError('Enter an amount.', 'invalid');
      const cat = db.get().categories.find((c) => c.id === e.categoryId);
      return insertTx({
        id: db.id('t'),
        type: 'expense',
        title: e.title?.trim() || cat?.short || 'Expense',
        categoryId: e.categoryId,
        accountId: e.accountId,
        amount: e.amount,
        date: e.date ?? today(),
        time: nowTime(),
        note: e.note,
        repeats: 'never',
      });
    }),

  addIncome: (e: NewEntry) =>
    simulate(() => {
      if (!(e.amount > 0)) throw new MockError('Enter an amount.', 'invalid');
      const cat = db.get().categories.find((c) => c.id === e.categoryId);
      return insertTx({
        id: db.id('t'),
        type: 'income',
        title: e.title?.trim() || cat?.short || 'Income',
        clientId: e.clientId,
        categoryId: e.categoryId,
        accountId: e.accountId,
        amount: e.amount,
        date: e.date ?? today(),
        time: nowTime(),
        note: e.note,
        repeats: 'never',
      });
    }),

  addTransfer: (t: { amount: Rupees; fromId: ID; toId: ID; date?: string; note?: string }) =>
    simulate(() => {
      if (!(t.amount > 0)) throw new MockError('Enter an amount.', 'invalid');
      if (t.fromId === t.toId) throw new MockError('Pick two different accounts.', 'invalid');
      const s = db.get();
      const from = s.accounts.find((a) => a.id === t.fromId);
      const to = s.accounts.find((a) => a.id === t.toId);
      return insertTx({
        id: db.id('t'),
        type: 'transfer',
        title: `${from?.name ?? 'Account'} → ${to?.name ?? 'Account'}`,
        accountId: t.fromId,
        toAccountId: t.toId,
        amount: t.amount,
        date: t.date ?? today(),
        time: nowTime(),
        note: t.note,
        repeats: 'never',
      });
    }),

  update: (id: ID, patch: Partial<Omit<Transaction, 'id'>>) =>
    simulate(() => {
      const next = { ...removeTx(id), ...patch, id };
      return insertTx({
        ...next,
        toAccountId: next.type === 'transfer' ? next.toAccountId : undefined,
        clientId: next.type === 'income' ? next.clientId : undefined,
      });
    }),

  remove: (id: ID) => simulate(() => removeTx(id)),

  /** Undo for delete and for a just-saved entry. */
  restore: (t: Transaction) => simulate(() => insertTx(t)),

  addRecentSearch: (q: string) =>
    simulate(() => {
      const term = q.trim();
      if (!term) return db.get().recentSearches;
      db.update((s) => ({
        ...s,
        recentSearches: [term, ...s.recentSearches.filter((x) => x !== term)].slice(0, 6),
      }));
      return db.get().recentSearches;
    }),
};

// ---------------------------------------------------------------- accounts

const setAccountArchived = (id: ID, archived: boolean) =>
  db.update((s) => ({
    ...s,
    accounts: s.accounts.map((a) => (a.id === id ? { ...a, archived } : a)),
  }));

export const accountsRepo = {
  upsert: (a: AccountInput) =>
    simulate(() => {
      if (!a.name.trim()) throw new MockError('Give the account a name.', 'invalid');
      const id = a.id ?? db.id('a');
      const before = db.get().accounts.find((x) => x.id === id);
      const next: Account = {
        ...a,
        id,
        name: a.name.trim(),
        balance: a.balance ?? before?.balance ?? 0,
        dueDate: a.dueDay ? nextDueDate(a.dueDay, today()) : undefined,
        archived: before?.archived ?? false,
      };
      db.update((s) => ({
        ...s,
        accounts: before ? s.accounts.map((x) => (x.id === id ? next : x)) : [...s.accounts, next],
      }));
      return next;
    }),
  archive: (id: ID) =>
    simulate(() => {
      setAccountArchived(id, true);
      return id;
    }),
  restore: (id: ID) =>
    simulate(() => {
      setAccountArchived(id, false);
      return db.get().accounts.find((a) => a.id === id)!;
    }),
};

// ---------------------------------------------------------------- books

/** A name for a book, unless it is empty or another open book has it. */
function freeBookName(name: string, besides?: ID): string {
  const trimmed = name.trim();
  if (!trimmed) throw new MockError('Give the book a name.', 'invalid');
  const same = (b: Book) => b.id !== besides && !b.closed && b.name.toLowerCase() === trimmed.toLowerCase();
  if (db.get().books.some(same)) throw new MockError(`A book named '${trimmed}' already exists.`, 'invalid');
  return trimmed;
}

function changeBook(id: ID, fn: (b: Book) => Book): Book {
  db.update((s) => ({ ...s, books: s.books.map((b) => (b.id === id ? fn(b) : b)) }));
  const book = db.get().books.find((b) => b.id === id);
  if (!book) throw new MockError('Book not found.', 'not_found');
  return book;
}

export const booksRepo = {
  /** Creates a business book with its cash account and its own starting categories. */
  create: (name: string) =>
    simulate(() => {
      const trimmed = freeBookName(name);
      const book: Book = { id: db.id('b'), name: trimmed, kind: 'business' };
      const cash: Account = {
        id: db.id('a'),
        name: `${trimmed} Cash`,
        type: 'cash',
        subtitle: 'In hand',
        balance: 0,
        includeInTotal: true,
        archived: false,
        bookId: book.id,
      };
      const starting = BUSINESS_CATEGORIES.map((c): Category => ({ ...c, id: db.id('c'), bookId: book.id }));
      db.update((s) => ({
        ...s,
        books: [...s.books, book],
        accounts: [...s.accounts, cash],
        categories: [...s.categories, ...starting],
      }));
      return book;
    }),
  /** The cash account made with the book is named after it, so it is renamed along. */
  rename: (id: ID, name: string) =>
    simulate(() => {
      const next = freeBookName(name, id);
      const before = db.get().books.find((b) => b.id === id)?.name;
      db.update((s) => ({
        ...s,
        accounts: s.accounts.map((a) =>
          a.bookId === id && a.name === `${before} Cash` ? { ...a, name: `${next} Cash` } : a,
        ),
      }));
      return changeBook(id, (b) => ({ ...b, name: next }));
    }),
  setClosed: (id: ID, closed: boolean) =>
    simulate(() => {
      const book = db.get().books.find((b) => b.id === id);
      if (book && !closed) freeBookName(book.name, id);
      return changeBook(id, (b) => ({ ...b, closed: closed || undefined }));
    }),
};

// ---------------------------------------------------------------- categories

export interface NewCategory {
  name: string;
  kind: CategoryKind;
  icon: IconName;
  bookId: ID;
}
export type CategoryPatch = Partial<Pick<NewCategory, 'name' | 'icon'>>;

/** The category already using a name in that book: one still in use before a removed one. */
function categoryNamed(name: string, kind: CategoryKind, bookId: ID, besides?: ID): Category | undefined {
  const same = db
    .get()
    .categories.filter(
      (c) =>
        c.id !== besides &&
        c.kind === kind &&
        bookOf(c) === bookId &&
        c.name.toLowerCase() === name.toLowerCase(),
    );
  return same.find((c) => !c.removed) ?? same[0];
}

function changeCategory(id: ID, fn: (c: Category) => Category): Category {
  db.update((s) => ({ ...s, categories: s.categories.map((c) => (c.id === id ? fn(c) : c)) }));
  const category = db.get().categories.find((c) => c.id === id);
  if (!category) throw new MockError('Category not found.', 'not_found');
  return category;
}

const nameTaken = (name: string, kind: CategoryKind) =>
  new MockError(`A category named '${name}' for type '${kind}' already exists.`, 'invalid');

export const categoriesRepo = {
  create: (c: NewCategory) =>
    simulate(() => {
      const name = c.name.trim();
      if (!name) throw new MockError('Give the category a name.', 'invalid');
      const existing = categoryNamed(name, c.kind, c.bookId);
      if (existing && !existing.removed) throw nameTaken(name, c.kind);
      if (existing) {
        return changeCategory(existing.id, (x) => ({ ...x, name, icon: c.icon, removed: undefined }));
      }
      const category: Category = {
        id: db.id('c'),
        name,
        short: shortLabel(name, c.kind),
        icon: c.icon,
        kind: c.kind,
        bookId: c.bookId === PERSONAL_BOOK_ID ? undefined : c.bookId,
      };
      // The user's own come before the ones a book starts with
      db.update((s) => ({ ...s, categories: [category, ...s.categories] }));
      return category;
    }),
  update: (id: ID, patch: CategoryPatch) =>
    simulate(() => {
      const before = db.get().categories.find((c) => c.id === id);
      if (!before) throw new MockError('Category not found.', 'not_found');
      const name = (patch.name ?? before.name).trim();
      if (!name) throw new MockError('Give the category a name.', 'invalid');
      const clash = categoryNamed(name, before.kind, bookOf(before), id);
      if (clash && !clash.removed) throw nameTaken(name, before.kind);
      const short = shortLabel(name, before.kind);
      // An entry saved without a title is called after its category, so it follows the new name
      db.update((s) => ({
        ...s,
        transactions: s.transactions.map((t) =>
          t.categoryId === id && (t.title === before.name || t.title === before.short)
            ? { ...t, title: short }
            : t,
        ),
      }));
      return changeCategory(id, (c) => ({ ...c, name, short, icon: patch.icon ?? c.icon }));
    }),
  setRemoved: (id: ID, removed: boolean) =>
    simulate(() => {
      const c = db.get().categories.find((x) => x.id === id);
      const clash = c && !removed ? categoryNamed(c.name, c.kind, bookOf(c), id) : undefined;
      if (c && clash && !clash.removed) throw nameTaken(c.name, c.kind);
      return changeCategory(id, (x) => ({ ...x, removed: removed || undefined }));
    }),
};

// ---------------------------------------------------------------- clients

export interface NewClient {
  name: string;
  bookId: ID;
}
export type NewBill = Omit<ClientBill, 'id'>;

/** A name for a client, unless it is empty or another client of that book has it. */
function freeClientName({ name, bookId }: NewClient, besides?: ID): string {
  const trimmed = name.trim();
  if (!trimmed) throw new MockError('Give the client a name.', 'invalid');
  const taken = db
    .get()
    .clients.some(
      (c) =>
        c.id !== besides &&
        !c.removed &&
        bookOf(c) === bookId &&
        c.name.toLowerCase() === trimmed.toLowerCase(),
    );
  if (taken) throw new MockError(`You already have a client named '${trimmed}'.`, 'invalid');
  return trimmed;
}

function changeClient(id: ID, fn: (c: DbState['clients'][number]) => DbState['clients'][number]): Client {
  db.update((s) => ({ ...s, clients: s.clients.map((c) => (c.id === id ? fn(c) : c)) }));
  const client = db.get().clients.find((c) => c.id === id);
  if (!client) throw new MockError('Client not found.', 'not_found');
  return withReceived(client);
}

function checkBill(b: NewBill): NewBill {
  if (!b.title.trim()) throw new MockError('Say what the bill is for.', 'invalid');
  if (!(b.amount > 0)) throw new MockError('Enter an amount.', 'invalid');
  return { title: b.title.trim(), amount: b.amount, date: b.date };
}

const ownBook = (bookId: ID) => (bookId === PERSONAL_BOOK_ID ? undefined : bookId);

export const clientsRepo = {
  create: (c: NewClient) =>
    simulate(() => {
      const client = { id: db.id('k'), name: freeClientName(c), bookId: ownBook(c.bookId), bills: [] };
      db.update((s) => ({ ...s, clients: [...s.clients, client] }));
      return withReceived(client);
    }),
  /** A payment is called after its client unless the user wrote something else, so it follows. */
  update: (id: ID, c: NewClient) =>
    simulate(() => {
      const name = freeClientName(c, id);
      const before = db.get().clients.find((x) => x.id === id)?.name;
      db.update((s) => ({
        ...s,
        transactions: s.transactions.map((t) =>
          t.clientId === id && t.title === before ? { ...t, title: name } : t,
        ),
      }));
      return changeClient(id, (x) => ({ ...x, name, bookId: ownBook(c.bookId) }));
    }),
  setRemoved: (id: ID, removed: boolean) =>
    simulate(() => {
      const client = db.get().clients.find((c) => c.id === id);
      if (client && !removed) freeClientName({ name: client.name, bookId: bookOf(client) }, id);
      return changeClient(id, (c) => ({ ...c, removed: removed || undefined }));
    }),
  addBill: (clientId: ID, b: NewBill) =>
    simulate(() => {
      const bill: ClientBill = { id: db.id('i'), ...checkBill(b) };
      changeClient(clientId, (c) => ({ ...c, bills: [...c.bills, bill] }));
      return bill;
    }),
  updateBill: (clientId: ID, id: ID, b: NewBill) =>
    simulate(() => {
      const bill: ClientBill = { id, ...checkBill(b) };
      changeClient(clientId, (c) => ({ ...c, bills: c.bills.map((x) => (x.id === id ? bill : x)) }));
      return bill;
    }),
  removeBill: (clientId: ID, id: ID) =>
    simulate(() => {
      changeClient(clientId, (c) => ({ ...c, bills: c.bills.filter((x) => x.id !== id) }));
      return id;
    }),
};

// ---------------------------------------------------------------- budget

function withBudget(month: MonthKey, fn: (b: Budget) => Budget) {
  db.update((s) => {
    const existing = s.budgets.find((b) => b.month === month) ?? { month, categories: [] };
    const next = fn(existing);
    return { ...s, budgets: [...s.budgets.filter((b) => b.month !== month), next] };
  });
}

export const budgetRepo = {
  setCategory: (month: MonthKey, c: CategoryBudget) =>
    simulate(() => {
      if (!(c.limit > 0)) throw new MockError('Set a limit above ₹0.', 'invalid');
      withBudget(month, (b) => ({
        ...b,
        categories: b.categories.some((x) => x.categoryId === c.categoryId)
          ? b.categories.map((x) => (x.categoryId === c.categoryId ? c : x))
          : [...b.categories, c],
      }));
      return c;
    }),
  removeCategory: (month: MonthKey, categoryId: ID) =>
    simulate(() => {
      withBudget(month, (b) => ({
        ...b,
        categories: b.categories.filter((x) => x.categoryId !== categoryId),
      }));
      return categoryId;
    }),
  replace: (month: MonthKey, categories: CategoryBudget[]) =>
    simulate(() => {
      withBudget(month, (b) => ({ ...b, categories }));
      return categories;
    }),
};

// ---------------------------------------------------------------- splits

export interface NewGroupExpense {
  groupId: ID;
  title: string;
  amount: Rupees;
  paidBy: ID;
  method: SplitMethod;
  shares: Record<ID, Rupees>;
  accountId?: ID;
  /** Your expense that this is the group side of: its entry goes, and this payment takes its place. */
  replacesId?: ID;
}

export const splitsRepo = {
  addExpense: ({ accountId, replacesId, ...e }: NewGroupExpense) =>
    simulate(() => {
      if (!(e.amount > 0)) throw new MockError('Enter an amount.', 'invalid');
      if (sumShares(e.shares) !== toPaise(e.amount))
        throw new MockError('Shares must add up to the total.', 'invalid');
      const me = db.get().user.id;
      const replaced = replacesId ? removeTx(replacesId) : undefined;
      const date = replaced?.date ?? today();
      const ge: GroupExpense = { id: db.id('ge'), icon: 'receipt', date, ...e };
      db.update((s) => ({ ...s, groupExpenses: [ge, ...s.groupExpenses] }));
      if (e.paidBy === me) {
        const group = db.get().groups.find((g) => g.id === e.groupId);
        insertTx({
          id: db.id('t'),
          type: 'split',
          title: e.title,
          accountId: accountId ?? 'hdfc',
          amount: e.amount,
          lentAmount: toPaise(e.amount - (e.shares[me] ?? 0)),
          date,
          time: replaced?.time ?? nowTime(),
          note: replaced?.note,
          groupId: e.groupId,
          groupExpenseId: ge.id,
          detail: `${group?.name ?? 'Group'} · you paid, split ${Object.values(e.shares).filter((v) => v > 0).length} ways`,
          repeats: 'never',
        });
      }
      return ge;
    }),
  removeExpense: (id: ID) =>
    simulate(() => {
      const linked = db.get().transactions.find((t) => t.groupExpenseId === id);
      if (linked) removeTx(linked.id);
      db.update((s) => ({ ...s, groupExpenses: s.groupExpenses.filter((g) => g.id !== id) }));
      return id;
    }),
  settle: (p: { withId: ID; amount: Rupees; method: SettlementMethod; direction: 'pay' | 'receive' }) =>
    simulate(() => {
      if (!(p.amount > 0)) throw new MockError('Enter an amount.', 'invalid');
      const me = db.get().user.id;
      const st: Settlement = {
        id: db.id('s'),
        fromId: p.direction === 'pay' ? me : p.withId,
        toId: p.direction === 'pay' ? p.withId : me,
        amount: toPaise(p.amount),
        method: p.method,
        date: today(),
      };
      db.update((s) => ({ ...s, settlements: [...s.settlements, st] }));
      return st;
    }),
  createGroup: (g: { name: string; memberEmails: string[] }) =>
    simulate(() => {
      if (!g.name.trim()) throw new MockError('Give the group a name.', 'invalid');
      const id = db.id('g');
      db.update((s) => ({
        ...s,
        groups: [
          ...s.groups,
          { id, name: g.name.trim(), memberIds: [s.user.id], createdAt: today(), createdBy: s.user.id },
        ],
      }));
      return id;
    }),
  /** Only the demo's own people can be added: "Karan" by an email that starts with their name. */
  addMember: (groupId: ID, email: string) =>
    simulate(() => {
      const name = email.trim().split('@')[0]?.toLowerCase();
      const person = db.get().people.find((p) => p.name.toLowerCase() === name);
      if (!person) throw new MockError(`${email.trim()} doesn’t have a DHAN account yet.`, 'invalid');
      db.update((s) => ({
        ...s,
        groups: s.groups.map((g) =>
          g.id === groupId ? { ...g, memberIds: [...new Set([...g.memberIds, person.id])] } : g,
        ),
      }));
      return groupId;
    }),
  undoSettlement: (id: ID) =>
    simulate(() => {
      db.update((s) => ({ ...s, settlements: s.settlements.filter((x) => x.id !== id) }));
      return id;
    }),
};

// ---------------------------------------------------------------- recurring

export interface NewRecurring {
  name: string;
  kind: Recurring['kind'];
  amount: Rupees;
  accountId: ID;
  nextDate: string;
  /** Day of the month it repeats on, when the next month is too short for it. */
  day?: number;
  categoryId?: ID;
  note?: string;
  auto?: boolean;
}
export type RecurringPatch = Partial<Pick<Recurring, 'name' | 'amount' | 'nextDate' | 'day'>>;

export const recurringRepo = {
  create: (r: NewRecurring) =>
    simulate(() => {
      if (!r.name.trim()) throw new MockError('Give it a name.', 'invalid');
      if (!(r.amount > 0)) throw new MockError('Enter an amount.', 'invalid');
      const id = db.id('rec');
      db.update((s) => ({
        ...s,
        recurring: [
          ...s.recurring,
          {
            id,
            name: r.name.trim(),
            kind: r.kind,
            amount: r.amount,
            categoryId: r.categoryId ?? '',
            accountId: r.accountId,
            nextDate: r.nextDate,
            day: r.day,
            auto: r.auto,
            note: r.note,
          },
        ],
      }));
      return id;
    }),
  update: (id: ID, patch: RecurringPatch) =>
    simulate(() => {
      db.update((s) => ({ ...s, recurring: s.recurring.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    }),
  remove: (id: ID) =>
    simulate(() => {
      db.update((s) => ({ ...s, recurring: s.recurring.filter((r) => r.id !== id) }));
    }),
  /** Adds the entries of repeating payments that have come due. Returns how many. */
  bookDue: () => simulate(() => 0),
};

// ---------------------------------------------------------------- net worth

export type AssetType = 'mutual_fund' | 'epf' | 'gold';
export type LoanType = 'personal_loan' | 'auto_loan' | 'mortgage' | 'student_loan';
export interface NewHolding {
  name: string;
  value: Rupees;
  /** An asset you own, or a loan you owe. */
  type: AssetType | LoanType;
}
export const isLoanType = (t: NewHolding['type']): t is LoanType => t.endsWith('loan') || t === 'mortgage';

const ASSET_ICONS: Record<AssetType, Asset['icon']> = { mutual_fund: 'chart', epf: 'shield', gold: 'coin' };
const LOAN_ICONS: Record<LoanType, Liability['icon']> = {
  personal_loan: 'card',
  auto_loan: 'car',
  mortgage: 'home',
  student_loan: 'doc',
};
const LOAN_LABELS: Record<LoanType, string> = {
  personal_loan: 'Personal loan',
  auto_loan: 'Vehicle loan',
  mortgage: 'Home loan',
  student_loan: 'Education loan',
};

export const netWorthRepo = {
  add: (h: NewHolding) =>
    simulate(() => {
      if (!h.name.trim()) throw new MockError('Give it a name.', 'invalid');
      if (!(h.value > 0)) throw new MockError('Enter an amount.', 'invalid');
      const t = h.type;
      if (isLoanType(t)) {
        const loan: Liability = {
          id: db.id('loan'),
          name: h.name.trim(),
          icon: LOAN_ICONS[t],
          value: toPaise(h.value),
          note: LOAN_LABELS[t],
        };
        db.update((s) => ({ ...s, liabilities: [...s.liabilities, loan] }));
        return loan.id;
      }
      const asset: Asset = {
        id: db.id('asset'),
        name: h.name.trim(),
        kind: t,
        icon: ASSET_ICONS[t],
        value: toPaise(h.value),
        updatedAt: today(),
      };
      db.update((s) => ({ ...s, assets: [...s.assets, asset] }));
      return asset.id;
    }),
};

// ---------------------------------------------------------------- goals

export const goalsRepo = {
  create: (g: { name: string; target: Rupees; targetDate: string; icon: string }) =>
    simulate(() => {
      if (!g.name.trim()) throw new MockError('Give the goal a name.', 'invalid');
      if (!(g.target > 0)) throw new MockError('Set a target above ₹0.', 'invalid');
      const id = db.id('goal');
      db.update((s) => ({
        ...s,
        goals: [
          ...s.goals,
          {
            id,
            name: g.name.trim(),
            icon: g.icon as Goal['icon'],
            target: toPaise(g.target),
            targetDate: g.targetDate,
            createdAt: today(),
            contributions: [],
          },
        ],
      }));
      return id;
    }),
  addContribution: (goalId: ID, amount: Rupees, accountId: ID) =>
    simulate(() => {
      if (!(amount > 0)) throw new MockError('Enter an amount.', 'invalid');
      const c: GoalContribution = { id: db.id('c'), amount: toPaise(amount), accountId, date: today() };
      db.update((s) => ({
        ...s,
        goals: s.goals.map((g) => (g.id === goalId ? { ...g, contributions: [c, ...g.contributions] } : g)),
      }));
      return c;
    }),
  removeContribution: (goalId: ID, contributionId: ID) =>
    simulate(() => {
      db.update((s) => ({
        ...s,
        goals: s.goals.map((g) =>
          g.id === goalId
            ? { ...g, contributions: g.contributions.filter((c) => c.id !== contributionId) }
            : g,
        ),
      }));
      return contributionId;
    }),
};

// ---------------------------------------------------------------- profile

export const profileRepo = {
  update: (patch: Partial<Pick<User, 'name' | 'email' | 'phone'>>) =>
    simulate(() => {
      db.update((s) => ({ ...s, user: { ...s.user, ...patch } }));
      return db.get().user;
    }),
};

// ---------------------------------------------------------------- AI (mock: the seed's canned answers)

export const aiRepo = {
  ask: (question: string) =>
    simulate(() => {
      const r = db.get().aiResponses.find((x) => x.question === question);
      if (!r) throw new MockError('Try one of the suggested questions.', 'invalid');
      return { answer: r.answer, stats: r.stats };
    }),
};

// ---------------------------------------------------------------- auth (mock, local only)

/** The mock account accepts this password; anything else shows the Log in error state. */
export const MOCK_PASSWORD = 'dhan-2026';
const MAX_ATTEMPTS = 3;
let failedAttempts = 0;

export const authRepo = {
  signIn: (email: string, password: string) =>
    simulate(() => {
      if (!email.includes('@')) throw new MockError('Enter a valid email address.', 'invalid');
      if (password !== MOCK_PASSWORD) {
        failedAttempts += 1;
        const left = Math.max(0, MAX_ATTEMPTS - failedAttempts);
        throw new MockError(String(left), 'invalid');
      }
      failedAttempts = 0;
      const cleanEmail = email.trim();
      const namePart = cleanEmail.split('@')[0] ?? 'User';
      const name = namePart.charAt(0).toUpperCase() + namePart.slice(1);
      const initials = namePart.slice(0, 2).toUpperCase();
      db.update((s) => ({
        ...s,
        user: {
          ...s.user,
          email: cleanEmail,
          name: s.user.email === cleanEmail ? s.user.name : name,
          initials: s.user.email === cleanEmail ? s.user.initials : initials,
        },
      }));
      return { email: cleanEmail };
    }),
  signUp: (name: string, email: string, password: string) =>
    simulate(() => {
      if (!name.trim()) throw new MockError('Enter your name.', 'invalid');
      if (!email.includes('@')) throw new MockError('Enter a valid email address.', 'invalid');
      if (password.length < 8) throw new MockError('Use at least 8 characters.', 'invalid');
      db.update((s) => ({ ...s, user: { ...s.user, name: name.trim(), email: email.trim() } }));
      return db.get().user;
    }),
  confirmReset: (_code: string, password: string): Promise<void> =>
    simulate(() => {
      if (password.length < 8) throw new MockError('Use at least 8 characters.', 'invalid');
    }),
  requestReset: (email: string) =>
    simulate(() => {
      if (!email.includes('@')) throw new MockError('Enter a valid email address.', 'invalid');
      return { email };
    }),
  signOut: (): Promise<void> => simulate(() => undefined),
  deleteAccount: (password: string): Promise<void> =>
    simulate(() => {
      if (!password) throw new MockError('Enter your password to confirm.', 'invalid');
    }),
  resetAttempts: () => {
    failedAttempts = 0;
  },
};

/** Test helper: restore the seed. */
export function resetMockData(): void {
  db.reset();
  failedAttempts = 0;
}
