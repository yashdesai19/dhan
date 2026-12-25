import { ChipGroup } from '@/components';
import { ALL_BOOKS_ID } from '@/utils/books';
import { useActiveBook, useSwitchBook } from './hooks';

/** Chips for moving between books. Hidden until the user has a business book. */
export function BookSwitcher() {
  const { id, books, hasBusiness } = useActiveBook();
  const switchBook = useSwitchBook();
  if (!hasBusiness) return null;
  return (
    <ChipGroup
      wrap={false}
      options={[...books.map((b) => ({ value: b.id, label: b.name })), { value: ALL_BOOKS_ID, label: 'All' }]}
      selected={[id]}
      onChange={([v]) => v && switchBook(v)}
    />
  );
}
