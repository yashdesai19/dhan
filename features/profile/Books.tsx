import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

import {
  Banner,
  Button,
  ConfirmSheet,
  Icon,
  IconButton,
  IconTile,
  ListCard,
  ListRow,
  Screen,
  SectionLabel,
  Sheet,
  SheetOver,
  SmallButton,
  TextField,
  TopBar,
  useSheet,
} from '@/components';
import { useAccounts, useCreateBook, useRenameBook, useSetBookClosed } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { useActiveBook, useSwitchBook } from '@/features/shared/hooks';
import { runUndo } from '@/features/shared/undo';
import { useToastStore } from '@/store/ui';
import { iconSize, space } from '@/theme';
import type { Book } from '@/types/domain';
import { inr } from '@/utils/format';

/** Rename a business book, or close it. */
function EditBook({ book }: { book: Book }) {
  const { close } = useSheet();
  const qc = useQueryClient();
  const accounts = useAccounts().data ?? [];
  const rename = useRenameBook();
  const setClosed = useSetBookClosed();
  const show = useToastStore((s) => s.show);
  const [name, setName] = useState(book.name);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: Error) => {
    setClosing(false);
    setError(e.message);
  };

  if (closing) {
    const left = accounts
      .filter((a) => a.bookId === book.id && !a.archived)
      .reduce((s, a) => s + a.balance, 0);
    return (
      <ConfirmSheet
        icon="archive"
        tone="neutral"
        title={`Close ${book.name}?`}
        body={
          'Its accounts, entries and clients leave your lists, totals and reports. Nothing is deleted: open it again whenever you like.' +
          (left > 0 ? ` It still holds ${inr(left)}, which stops counting in your balance.` : '')
        }
        confirmLabel="Close book"
        cancelLabel="Keep it open"
        loading={setClosed.isPending}
        onConfirm={() =>
          setClosed.mutate(
            { id: book.id, closed: true },
            {
              onSuccess: () =>
                close(() =>
                  show({
                    message: `${book.name} closed`,
                    actionLabel: 'Undo',
                    placement: 'bottom',
                    onAction: () => runUndo(() => undo.closedBook(qc, book.id)),
                  }),
                ),
              onError,
            },
          )
        }
      />
    );
  }

  return (
    <>
      <TextField label="Book name" value={name} onChangeText={setName} maxLength={60} error={error} />
      <Button
        label="Save name"
        disabled={!name.trim() || name.trim() === book.name}
        loading={rename.isPending}
        onPress={() => {
          setError(null);
          rename.mutate({ id: book.id, name }, { onSuccess: () => close(), onError });
        }}
      />
      <Button label="Close this book" kind="ghost" size="sm" onPress={() => setClosing(true)} />
    </>
  );
}

export function BooksScreen() {
  const router = useRouter();
  const { id, books, closed } = useActiveBook();
  const switchBook = useSwitchBook();
  const show = useToastStore((s) => s.show);
  const create = useCreateBook();
  const reopen = useSetBookClosed();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<Book | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: Error) => setError(e.message);

  const add = () => {
    setError(null);
    create.mutate(name.trim(), {
      onSuccess: (b) => {
        setName('');
        switchBook(b.id);
        show({ message: `${b.name} is ready`, placement: 'bottom' });
      },
      onError,
    });
  };

  return (
    <SheetOver
      sheet={
        editing ? (
          <Sheet title={editing.name} label={`Edit ${editing.name}`} onClosed={() => setEditing(null)}>
            <EditBook book={editing} />
          </Sheet>
        ) : null
      }
    >
      <Screen gap={space[20]} keyboard>
        <TopBar title="Books" />
        <Banner icon="info" tone="neutral">
          Keep each business apart from your personal money, with its own accounts, categories and profit.
          Moving money between books is a transfer, so it never counts as income or spending.
        </Banner>
        <ListCard>
          {books.map((b) => (
            <View key={b.id} style={styles.row}>
              <View style={styles.grow}>
                <ListRow
                  leading={<IconTile icon={b.kind === 'business' ? 'briefcase' : 'home'} size="sm" />}
                  title={b.name}
                  subtitle={b.kind === 'business' ? 'Business' : 'Your own money'}
                  trailing={
                    b.id === id ? <Icon name="check" size={iconSize.lg} color="primary" /> : undefined
                  }
                  onPress={() => {
                    switchBook(b.id);
                    router.back();
                  }}
                />
              </View>
              {b.kind === 'business' ? (
                <IconButton
                  variant="bare"
                  icon="edit"
                  accessibilityLabel={`Edit ${b.name}`}
                  onPress={() => setEditing(b)}
                />
              ) : null}
            </View>
          ))}
        </ListCard>
        <View style={styles.gap10}>
          <SectionLabel>Add a business</SectionLabel>
          <TextField
            label="Business name"
            value={name}
            onChangeText={setName}
            placeholder="Sharma Traders"
            maxLength={60}
          />
          <Button label="Create book" onPress={add} loading={create.isPending} disabled={!name.trim()} />
        </View>
        {error ? (
          <Banner icon="alert" tone="error">
            {error}
          </Banner>
        ) : null}
        {closed.length ? (
          <View style={styles.gap10}>
            <SectionLabel>Closed books</SectionLabel>
            <ListCard>
              {closed.map((b) => (
                <ListRow
                  key={b.id}
                  leading={<IconTile icon="archive" size="sm" />}
                  title={b.name}
                  subtitle="Hidden, with everything in it kept"
                  trailing={
                    <SmallButton
                      label="Open again"
                      disabled={reopen.isPending}
                      onPress={() => {
                        setError(null);
                        reopen.mutate({ id: b.id, closed: false }, { onError });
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

const styles = StyleSheet.create({
  gap10: { gap: space[10] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  grow: { flex: 1 },
});
