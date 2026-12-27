export const qk = {
  user: ['user'],
  accounts: ['accounts'],
  books: ['books'],
  categories: ['categories'],
  clients: ['clients'],
  transactions: ['transactions'],
  budgets: ['budgets'],
  people: ['people'],
  groups: ['groups'],
  groupExpenses: ['groupExpenses'],
  settlements: ['settlements'],
  goals: ['goals'],
  recurring: ['recurring'],
  assets: ['assets'],
  liabilities: ['liabilities'],
  history: ['history'],
  aiResponses: ['aiResponses'],
  devices: ['devices'],
  recentSearches: ['recentSearches'],
} as const;

export type QueryKeyName = keyof typeof qk;
