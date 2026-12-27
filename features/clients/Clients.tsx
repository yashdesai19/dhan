import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  Avatar,
  Banner,
  Button,
  EmptyState,
  IconButton,
  ListCard,
  ListRow,
  Money,
  RowAmount,
  Screen,
  SectionLabel,
  SheetOver,
  Skeleton,
  SmallButton,
  Text,
  TopBar,
} from '@/components';
import { useSetClientRemoved } from '@/data/queries';
import { BookSwitcher } from '@/features/shared/BookSwitcher';
import { useActiveBook, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { space } from '@/theme';
import { ALL_BOOKS_ID, PERSONAL_BOOK_ID } from '@/utils/books';
import { bookOf } from '@/utils/categories';
import { clientRows, owedByClients, statusLine } from '@/utils/clients';
import { initials, inrExact, plural } from '@/utils/format';
import { ClientSheet } from './ClientSheet';
import { useBookClients } from './useBookClients';

/** Who the user works for, and how much each still has to pay. */
export function ClientsScreen() {
  const router = useRouter();
  const { today } = useToday();
  const { id, book, books } = useActiveBook();
  const { here, open, removed, query } = useBookClients();
  const setRemoved = useSetClientRemoved();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => clientRows(here), [here]);
  const owing = rows.filter((r) => r.status.pending > 0).length;
  const all = id === ALL_BOOKS_ID;
  const bookName = (bookId: string) => books.find((b) => b.id === bookId)?.name;
  // With every book on show, clients are most likely the business's
  const startIn = all ? (books.find((b) => b.kind === 'business')?.id ?? PERSONAL_BOOK_ID) : id;

  if (query.isLoadingError) {
    return (
      <Screen gap={space[22]}>
        <TopBar title="Clients" />
        <LoadError what="your clients" onRetry={() => void query.refetch()} />
      </Screen>
    );
  }

  return (
    <SheetOver sheet={adding ? <ClientSheet bookId={startIn} onClosed={() => setAdding(false)} /> : null}>
      <Screen
        gap={space[22]}
        refresh={{ refreshing: query.isRefetching, onRefresh: () => void query.refetch() }}
      >
        <TopBar
          title="Clients"
          trailing={
            <IconButton icon="plus" accessibilityLabel="New client" onPress={() => setAdding(true)} />
          }
        />
        <BookSwitcher />
        {query.isPending ? (
          <Skeleton width={200} height={56} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="users"
            title={open.length ? `No clients in ${book?.name ?? 'this book'}` : 'No clients yet'}
            body={
              open.length
                ? 'Your other books have some. Choose one above to see them.'
                : 'Add who you work for and what you billed them. DHAN shows how much each one still has to pay.'
            }
          />
        ) : (
          <>
            <View style={styles.gap6}>
              <Text variant="small" color="muted">
                {owing ? `Pending from ${plural(owing, 'client', 'clients')}` : 'Nothing pending'}
              </Text>
              <Money amount={owedByClients(here)} exact size="hero" />
            </View>
            <ListCard>
              {rows.map(({ client, status }) => {
                const line = [statusLine(status, today), all ? bookName(bookOf(client)) : undefined]
                  .filter(Boolean)
                  .join(' · ');
                const amount = inrExact(Math.abs(status.pending));
                return (
                  <ListRow
                    key={client.id}
                    leading={<Avatar initials={initials(client.name)} soft />}
                    title={client.name}
                    subtitle={line}
                    trailing={<RowAmount value={amount} color={status.pending > 0 ? 'ink' : 'muted'} />}
                    chevron
                    onPress={() => router.push(`/clients/${client.id}`)}
                    accessibilityLabel={`${client.name}, ${status.pending > 0 ? `${amount} pending, ` : ''}${line}`}
                  />
                );
              })}
            </ListCard>
          </>
        )}
        <Button label="+ New client" kind="dashed" size="md" onPress={() => setAdding(true)} />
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
                  title={c.name}
                  subtitle="Bills and payments are kept"
                  trailing={
                    <SmallButton
                      label="Bring back"
                      accessibilityHint={`Lists ${c.name} again`}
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

const styles = StyleSheet.create({ gap6: { gap: space[6] }, gap10: { gap: space[10] } });
