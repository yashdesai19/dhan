import { useMemo } from 'react';

import { useClients } from '@/data/queries';
import { useActiveBook } from '@/features/shared/hooks';
import type { Client } from '@/types/domain';
import { ALL_BOOKS_ID } from '@/utils/books';
import { bookOf } from '@/utils/categories';

const NONE: Client[] = [];

/** The user's clients, without those of closed books. */
export function useBookClients() {
  const query = useClients();
  const { id, books } = useActiveBook();
  const all = query.data ?? NONE;
  const lists = useMemo(() => {
    const listed = all.filter((c) => books.some((b) => b.id === bookOf(c)));
    const shown = (c: Client) => id === ALL_BOOKS_ID || bookOf(c) === id;
    const open = listed.filter((c) => !c.removed);
    return {
      /** In every book: a client can pay into an account of any of them. */
      open,
      /** In the book on show. */
      here: open.filter(shown),
      /** Put away, in the book on show. */
      removed: listed.filter((c) => c.removed && shown(c)),
    };
  }, [all, books, id]);
  return { ...lists, query };
}
