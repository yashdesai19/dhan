// Every book keeps its own list of categories. These helpers know the ones a book starts with, and
// which to offer for a new entry.
import type { IconName } from '@/components/icons/paths';
import type { Account, Book, Category, CategoryKind, ChartToken, ID } from '@/types/domain';

export const PERSONAL_BOOK_ID = 'personal';

export interface StandardCategory {
  name: string;
  /** Label on chips and in rows, and the title of an entry saved without one. */
  short: string;
  icon: IconName;
  kind: CategoryKind;
  chartToken?: ChartToken;
}

/** What Personal starts with. The server adds them at sign-up; the user can change all of them. */
export const PERSONAL_CATEGORIES: StandardCategory[] = [
  { name: 'Food', short: 'Food', icon: 'food', kind: 'expense', chartToken: 'chart2' },
  { name: 'Transport', short: 'Transport', icon: 'car', kind: 'expense', chartToken: 'chart3' },
  { name: 'Shopping', short: 'Shopping', icon: 'bag', kind: 'expense', chartToken: 'chart4' },
  { name: 'Bills', short: 'Bills', icon: 'bolt', kind: 'expense', chartToken: 'chart1' },
  { name: 'Health', short: 'Health', icon: 'heart', kind: 'expense' },
  { name: 'Fun and subscriptions', short: 'Fun', icon: 'film', kind: 'expense' },
  { name: 'Home', short: 'Home', icon: 'home', kind: 'expense' },
  { name: 'Gifts', short: 'Gifts', icon: 'gift', kind: 'expense' },
  { name: 'Salary', short: 'Salary', icon: 'income', kind: 'income' },
  { name: 'Freelancing', short: 'Freelancing', icon: 'briefcase', kind: 'income' },
  { name: 'Business', short: 'Business', icon: 'briefcase', kind: 'income' },
  { name: 'Gift', short: 'Gift', icon: 'gift', kind: 'income' },
  { name: 'Cashback', short: 'Cashback', icon: 'coin', kind: 'income' },
  { name: 'Interest', short: 'Interest', icon: 'percent', kind: 'income' },
  { name: 'Other', short: 'Other', icon: 'coin', kind: 'income' },
];

/** What every business book starts with. */
export const BUSINESS_CATEGORIES: StandardCategory[] = [
  { name: 'Stock purchase', short: 'Stock', icon: 'bag', kind: 'expense' },
  { name: 'Shop rent', short: 'Rent', icon: 'home', kind: 'expense' },
  { name: 'Staff salary', short: 'Staff', icon: 'users', kind: 'expense' },
  { name: 'Utilities', short: 'Utilities', icon: 'bolt', kind: 'expense' },
  { name: 'Business travel', short: 'Travel', icon: 'car', kind: 'expense' },
  { name: 'Other business expense', short: 'Other', icon: 'tag', kind: 'expense' },
  { name: 'Sales', short: 'Sales', icon: 'income', kind: 'income' },
  { name: 'Services', short: 'Services', icon: 'briefcase', kind: 'income' },
  { name: 'Other business income', short: 'Other', icon: 'coin', kind: 'income' },
];

export const categoryKey = (name: string, kind: string) => `${kind}:${name.trim().toLowerCase()}`;

const STANDARD = new Map<string, StandardCategory>(
  [...PERSONAL_CATEGORIES, ...BUSINESS_CATEGORIES].map((c) => [categoryKey(c.name, c.kind), c]),
);

/** How a category DHAN starts books with is shown; nothing for one the user named. */
export const standardCategory = (name: string, kind: string): StandardCategory | undefined =>
  STANDARD.get(categoryKey(name, kind));

export const shortLabel = (name: string, kind: string): string =>
  standardCategory(name, kind)?.short ?? name.trim();

export const bookOf = (x: Pick<Account | Category, 'bookId'>): ID => x.bookId ?? PERSONAL_BOOK_ID;

/** The categories a book offers for new entries, in its own order. */
export function categoriesOf(categories: readonly Category[], bookId: ID, kind: CategoryKind): Category[] {
  return categories.filter((c) => !c.removed && c.kind === kind && bookOf(c) === bookId);
}

/**
 * The category to use when an entry changes book or type: the one with the same name there ("Rent"
 * in one shop is "Rent" in the other), or nothing when that list has none.
 */
export function sameCategoryIn(
  categories: readonly Category[],
  id: ID | undefined,
  bookId: ID,
  kind: CategoryKind,
): Category | undefined {
  const offered = categoriesOf(categories, bookId, kind);
  const here = offered.find((c) => c.id === id);
  if (here) return here;
  const from = categories.find((c) => c.id === id);
  return from && offered.find((c) => c.name.toLowerCase() === from.name.toLowerCase());
}

/**
 * Chip labels: the short form, or the full name where two would read the same ("Other" spending and
 * "Other" income). Two books can both have "Rent", so those also say which book.
 */
export function categoryOptions(
  categories: readonly Category[],
  books: readonly Book[] = [],
): { value: ID; label: string }[] {
  const repeated = (label: (c: Category) => string) => {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const c of categories) (seen.has(label(c)) ? twice : seen).add(label(c));
    return twice;
  };
  const shorts = repeated((c) => c.short);
  const named = (c: Category) => (shorts.has(c.short) ? c.name : c.short);
  const names = repeated(named);
  return categories.map((c) => {
    const label = named(c);
    const book = names.has(label) ? books.find((b) => b.id === bookOf(c))?.name : undefined;
    return { value: c.id, label: book ? `${label} · ${book}` : label };
  });
}

/** An entry saved without a title is called after its category, or its type when it has none. */
export function isAutoTitle(title: string, category?: Category): boolean {
  return ['', 'Expense', 'Income', category?.short, category?.name].includes(title.trim());
}

/** The icons a category can have, with what to call them for a screen reader. */
export const CATEGORY_ICONS: { icon: IconName; label: string }[] = [
  { icon: 'tag', label: 'Tag' },
  { icon: 'bag', label: 'Bag' },
  { icon: 'home', label: 'Building' },
  { icon: 'users', label: 'People' },
  { icon: 'briefcase', label: 'Briefcase' },
  { icon: 'bolt', label: 'Electricity' },
  { icon: 'car', label: 'Car' },
  { icon: 'food', label: 'Food' },
  { icon: 'income', label: 'Money in' },
  { icon: 'coin', label: 'Coin' },
  { icon: 'cash', label: 'Cash' },
  { icon: 'card', label: 'Card' },
  { icon: 'bank', label: 'Bank' },
  { icon: 'percent', label: 'Percent' },
  { icon: 'receipt', label: 'Receipt' },
  { icon: 'doc', label: 'Document' },
  { icon: 'phone', label: 'Phone' },
  { icon: 'laptop', label: 'Laptop' },
  { icon: 'wifi', label: 'Internet' },
  { icon: 'globe', label: 'Online' },
  { icon: 'plane', label: 'Travel' },
  { icon: 'shield', label: 'Insurance' },
  { icon: 'heart', label: 'Health' },
  { icon: 'dumbbell', label: 'Fitness' },
  { icon: 'film', label: 'Entertainment' },
  { icon: 'gift', label: 'Gift' },
  { icon: 'camera', label: 'Camera' },
  { icon: 'key', label: 'Key' },
];
