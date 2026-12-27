// In-memory mock database (spec §13, step 1). Only repositories import this file.
import * as seed from './seed';
import type {
  AIResponse,
  Account,
  Asset,
  Book,
  Budget,
  Category,
  Client,
  Device,
  Goal,
  Group,
  GroupExpense,
  Liability,
  MonthHistory,
  Person,
  Recurring,
  Settlement,
  Transaction,
  User,
} from '@/types/domain';

export interface DbState {
  user: User;
  accounts: Account[];
  /** Business books only; Personal is implied. */
  books: Book[];
  categories: Category[];
  /** What each has paid isn't kept here: it is the sum of their entries. */
  clients: Omit<Client, 'received'>[];
  transactions: Transaction[];
  budgets: Budget[];
  people: Person[];
  groups: Group[];
  groupExpenses: GroupExpense[];
  settlements: Settlement[];
  goals: Goal[];
  recurring: Recurring[];
  assets: Asset[];
  liabilities: Liability[];
  history: MonthHistory[];
  aiResponses: AIResponse[];
  devices: Device[];
  recentSearches: string[];
}

function fromSeed(): DbState {
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return clone({
    user: seed.user,
    accounts: seed.accounts,
    books: [],
    categories: seed.categories,
    clients: [],
    transactions: seed.transactions,
    budgets: seed.budgets,
    people: seed.people,
    groups: seed.groups,
    groupExpenses: seed.groupExpenses,
    settlements: seed.settlements,
    goals: seed.goals,
    recurring: seed.recurring,
    assets: seed.assets,
    liabilities: seed.liabilities,
    history: seed.history,
    aiResponses: seed.aiResponses,
    devices: seed.devices,
    recentSearches: seed.recentSearches,
  });
}

let state: DbState = fromSeed();
let idCounter = 1000;

export const db = {
  get(): Readonly<DbState> {
    return state;
  },
  /** Immutable update: callers return the next state. */
  update(fn: (s: DbState) => DbState): void {
    state = fn(state);
  },
  reset(): void {
    state = fromSeed();
    idCounter = 1000;
  },
  id(prefix: string): string {
    idCounter += 1;
    return `${prefix}${idCounter}`;
  },
};
