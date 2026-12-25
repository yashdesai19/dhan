// Which account and category a new entry starts on.
import type { Account, Category, CategoryKind, ID } from '@/types/domain';
import { ALL_BOOKS_ID } from './books';
import { PERSONAL_BOOK_ID, bookOf, categoriesOf, sameCategoryIn } from './categories';

export interface DraftIds {
  accountId: ID;
  fromId: ID;
  toId: ID;
  categoryId: ID;
  incomeSourceId: ID;
  /** The book on show when these were chosen. */
  bookId?: ID;
}

/**
 * What to change so a draft points at accounts and categories that exist. Its accounts start in the
 * book on show and are chosen again when that changes; one the user picked stays, whichever book it
 * is in. The categories always follow the account's book.
 */
export function fixDraftIds(
  draft: DraftIds,
  accounts: readonly Account[],
  categories: readonly Category[],
  activeBookId?: ID,
): Partial<DraftIds> {
  const live = accounts.filter((a) => !a.archived);
  if (live.length === 0) return {};
  const oneBook = activeBookId && activeBookId !== ALL_BOOKS_ID ? activeBookId : undefined;
  const shown = oneBook ? live.filter((a) => bookOf(a) === oneBook) : live;
  const switched = activeBookId !== undefined && draft.bookId !== activeBookId;
  const usable = (id: ID) => (switched ? shown : live).some((a) => a.id === id);

  // With no account in this book there is nothing to start on: money must not land in another one
  const accountId = usable(draft.accountId) ? draft.accountId : (shown[0]?.id ?? '');
  const fromId = usable(draft.fromId) ? draft.fromId : (shown[0] ?? live[0]!).id;
  let toId = draft.toId;
  if (!usable(toId) || toId === fromId) {
    const others = live.filter((a) => a.id !== fromId);
    toId = (others.find((a) => shown.includes(a)) ?? others[0] ?? live[0]!).id;
  }

  const account = live.find((a) => a.id === accountId);
  const book = account ? bookOf(account) : (oneBook ?? PERSONAL_BOOK_ID);
  const offered = (id: ID, kind: CategoryKind) =>
    (sameCategoryIn(categories, id, book, kind) ?? categoriesOf(categories, book, kind)[0])?.id ?? id;

  const next: DraftIds = {
    accountId,
    fromId,
    toId,
    categoryId: offered(draft.categoryId, 'expense'),
    incomeSourceId: offered(draft.incomeSourceId, 'income'),
    bookId: activeBookId ?? draft.bookId,
  };
  const keys = Object.keys(next) as (keyof DraftIds)[];
  return Object.fromEntries(keys.filter((k) => next[k] !== draft[k]).map((k) => [k, next[k]]));
}
