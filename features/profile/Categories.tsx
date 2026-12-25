import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Banner,
  ChipGroup,
  IconButton,
  IconTile,
  ListCard,
  ListRow,
  Screen,
  SectionLabel,
  SegmentedControl,
  SheetOver,
  SmallButton,
  Text,
  TopBar,
} from '@/components';
import { useSetCategoryRemoved } from '@/data/queries';
import { CategorySheet } from '@/features/shared/CategorySheet';
import { useActiveBook, useMoneyData, useToday } from '@/features/shared/hooks';
import { space } from '@/theme';
import type { Category, CategoryKind, ID } from '@/types/domain';
import { ALL_BOOKS_ID, PERSONAL_BOOK_ID } from '@/utils/books';
import { bookOf, categoriesOf } from '@/utils/categories';
import { inr } from '@/utils/format';
import { inMonth } from '@/utils/summary';

export function CategoriesScreen() {
  const { month } = useToday();
  const active = useActiveBook();
  const money = useMoneyData('all');
  const setRemoved = useSetCategoryRemoved();
  const [chosenBook, setChosenBook] = useState<ID | null>(null);
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bookId = chosenBook ?? (active.id === ALL_BOOKS_ID ? PERSONAL_BOOK_ID : active.id);

  const { rows, removed } = useMemo(() => {
    const txs = inMonth(money.transactions, month);
    return {
      rows: categoriesOf(money.categories, bookId, kind).map((c) => {
        const mine = txs.filter((t) => t.categoryId === c.id);
        return { c, count: mine.length, total: mine.reduce((s, t) => s + t.amount, 0) };
      }),
      // One provided to everyone isn't the user's to bring back
      removed: money.categories.filter(
        (c) => c.removed && !c.shared && c.kind === kind && bookOf(c) === bookId,
      ),
    };
  }, [money.transactions, money.categories, month, bookId, kind]);

  return (
    <SheetOver
      sheet={
        editing ? (
          <CategorySheet
            category={editing === 'new' ? undefined : editing}
            bookId={bookId}
            kind={kind}
            onClosed={() => setEditing(null)}
          />
        ) : null
      }
    >
      <Screen gap={space[18]}>
        <TopBar
          title="Categories"
          trailing={
            <IconButton icon="plus" accessibilityLabel="Add category" onPress={() => setEditing('new')} />
          }
        />
        {active.hasBusiness ? (
          <ChipGroup
            wrap={false}
            options={active.books.map((b) => ({ value: b.id, label: b.name }))}
            selected={[bookId]}
            onChange={([v]) => v && setChosenBook(v)}
          />
        ) : null}
        <SegmentedControl
          accessibilityLabel="Category type"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'expense', label: 'Expense' },
            { value: 'income', label: 'Income' },
          ]}
        />
        {rows.length ? (
          <ListCard>
            {rows.map(({ c, count, total }) => (
              <ListRow
                key={c.id}
                leading={<IconTile icon={c.icon} />}
                title={c.name}
                subtitle={count ? `${count} this month · ${inr(total)}` : 'None this month'}
                chevron={!c.shared}
                accessibilityHint={c.shared ? undefined : 'Edits this category'}
                onPress={c.shared ? undefined : () => setEditing(c)}
              />
            ))}
          </ListCard>
        ) : money.loading ? null : (
          <Text variant="small" color="muted">
            {`No ${kind} categories here. Tap + to add one.`}
          </Text>
        )}
        {error ? (
          <Banner icon="alert" tone="error">
            {error}
          </Banner>
        ) : null}
        {removed.length ? (
          <View style={styles.gap10}>
            <SectionLabel>Removed</SectionLabel>
            <ListCard>
              {removed.map((c) => (
                <ListRow
                  key={c.id}
                  leading={<IconTile icon={c.icon} />}
                  title={c.name}
                  subtitle="Kept on older entries"
                  trailing={
                    <SmallButton
                      label="Bring back"
                      disabled={setRemoved.isPending}
                      onPress={() => {
                        setError(null);
                        setRemoved.mutate(
                          { id: c.id, removed: false },
                          { onError: (e) => setError(e.message) },
                        );
                      }}
                    />
                  }
                />
              ))}
            </ListCard>
          </View>
        ) : null}
      </Screen>
    </SheetOver>
  );
}

const styles = StyleSheet.create({ gap10: { gap: space[10] } });
