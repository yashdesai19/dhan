// Add expense and Add income: the fastest flows in the app (spec §14).
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';

import {
  AmountDisplay,
  Banner,
  Button,
  ChipGroup,
  Keypad,
  SheetOver,
  TextButton,
  TextField,
  type KeypadKey,
} from '@/components';
import { useAccounts, useAddExpense, useAddIncome, useCategories, useCreateRecurring } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { isApiMode } from '@/data/repositories';
import { ClientPicker } from '@/features/clients/ClientSheet';
import { useBookClients } from '@/features/clients/useBookClients';
import { AccountSheet } from '@/features/shared/AccountSheet';
import { CategorySheet } from '@/features/shared/CategorySheet';
import { DateSheet } from '@/features/shared/DateSheet';
import { useActiveBook, useToday } from '@/features/shared/hooks';
import { useReturnTo } from '@/features/shared/nav';
import { runUndo } from '@/features/shared/undo';
import { amountValue, pressKey, useEntryDraftStore } from '@/store/drafts';
import { useHighlightStore, useToastStore } from '@/store/ui';
import { layout, space, useColors } from '@/theme';
import type { CategoryKind, ID, Transaction } from '@/types/domain';
import { ALL_BOOKS_ID, PERSONAL_BOOK_ID } from '@/utils/books';
import { bookOf, categoriesOf, categoryOptions } from '@/utils/categories';
import { clientStatus } from '@/utils/clients';
import { dateLabel, dayLabel, dayMonth, monthOf } from '@/utils/dates';
import { formatAmountInput, inrExact } from '@/utils/format';
import { firstRepeat } from '@/utils/recurring';
import { EntryHeader, EntryPill, useValidDraftIds } from './EntryParts';

type Picker = 'account' | 'date' | 'category' | 'client';

function useEntry(kind: CategoryKind) {
  const { today, month } = useToday();
  const accountsQuery = useAccounts();
  const categoriesQuery = useCategories();
  // Every open book's accounts: the one chosen decides which book the entry goes in
  const accounts = accountsQuery.data ?? [];
  const categories = categoriesQuery.data ?? [];
  const loading = accountsQuery.isPending || categoriesQuery.isPending;
  const active = useActiveBook();
  const { open: clients, query: clientsQuery } = useBookClients();
  const { clientId: payerId } = useLocalSearchParams<{ clientId?: ID }>();
  const payer = clients.find((c) => c.id === payerId);
  // Opened from a client's page, it starts on an account of the client's book
  useValidDraftIds(accounts, categories, payer ? bookOf(payer) : active.id);
  const draft = useEntryDraftStore((s) => s.draft);
  const patch = useEntryDraftStore((s) => s.patch);
  const reset = useEntryDraftStore((s) => s.reset);
  const restore = useEntryDraftStore((s) => s.restore);
  const show = useToastStore((s) => s.show);
  const highlight = useHighlightStore((s) => s.set);
  const returnTo = useReturnTo();
  const qc = useQueryClient();
  const addExpense = useAddExpense();
  const addIncome = useAddIncome();
  const [picking, setPicking] = useState<Picker | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(!!draft.note);
  // One the screen was opened for isn't put in the draft, where the next entry would find it
  const [clientId, setClientId] = useState(payerId ?? draft.clientId);
  const client = kind === 'income' ? clients.find((c) => c.id === clientId) : undefined;
  // What a client pays is entered when it comes, never by itself
  const repeat = !!draft.repeat && !client;
  const addRecurring = useCreateRecurring();

  const account = accounts.find((a) => a.id === draft.accountId && !a.archived);
  const shownBook = active.id === ALL_BOOKS_ID ? PERSONAL_BOOK_ID : active.id;
  const bookId = account ? bookOf(account) : shownBook;
  const book = active.books.find((b) => b.id === bookId);
  const offered = categoriesOf(categories, bookId, kind);
  const field = kind === 'expense' ? 'categoryId' : 'incomeSourceId';
  const category = offered.find((c) => c.id === draft[field]);
  const value = amountValue(draft.amount);

  const saved = (t: Transaction, snapshot: typeof draft, recurring?: { id?: ID; next: string }) => {
    const elsewhere = active.id !== ALL_BOOKS_ID && bookId !== active.id ? ` in ${book?.name ?? ''}` : '';
    const when = monthOf(t.date) === month ? '' : ` · ${dayLabel(t.date, today)}`;
    const repeats = !recurring
      ? ''
      : recurring.id
        ? ` · repeats on ${dayMonth(recurring.next)}`
        : ' · couldn’t set it to repeat';
    reset();
    highlight(t.id);
    if (payerId && router.canGoBack()) router.back();
    else returnTo('/(tabs)');
    show({
      message: `${kind === 'expense' ? 'Expense saved' : 'Income added'} · ${t.title} ${inrExact(t.amount)}${elsewhere}${when}${repeats}`,
      actionLabel: 'Undo',
      onAction: () =>
        runUndo(async () => {
          await undo.createdTransaction(qc, t.id, recurring?.id);
          restore(snapshot);
          router.push(kind === 'expense' ? '/add/expense' : '/add/income');
        }),
    });
  };

  const save = () => {
    setError(null);
    if (!loading && !account) {
      setError(
        accountsQuery.isLoadingError
          ? 'Couldn’t load your accounts. Check your connection and try again.'
          : `Add an account to ${active.hasBusiness ? (book?.name ?? 'this book') : 'DHAN'} first.`,
      );
      return;
    }
    if (!loading && !category) {
      setError('Choose a category.');
      return;
    }
    const snapshot = { ...draft, clientId: client?.id };
    const add = kind === 'expense' ? addExpense : addIncome;
    add.mutate(
      {
        amount: value,
        // Still loading: keep the draft's own ids rather than dropping the tap
        categoryId: category?.id ?? draft[field],
        accountId: account?.id ?? draft.accountId,
        date: draft.date,
        note: draft.note || undefined,
        clientId: client?.id,
        // Called after the client, so lists and reports say who paid
        title: client?.name,
      },
      {
        onSuccess: (t) => {
          if (!repeat) return saved(t, snapshot);
          const next = firstRepeat(t.date, today);
          addRecurring.mutate(
            {
              name: t.title,
              kind: kind === 'income' ? 'income' : 'bill',
              amount: t.amount,
              accountId: t.accountId ?? draft.accountId,
              categoryId: t.categoryId,
              note: t.note,
              nextDate: next,
              day: Number(t.date.slice(8, 10)),
              auto: true,
            },
            {
              onSuccess: (id) => saved(t, snapshot, { id, next }),
              // The entry itself is saved: say what isn't, rather than have it entered twice
              onError: () => saved(t, snapshot, { next }),
            },
          );
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  /** Closing the note removes it: one that can't be seen must not be saved. */
  const toggleNote = () => {
    if (noteOpen) patch({ note: '' });
    setNoteOpen(!noteOpen);
  };

  /** Carries what was entered over to Split, so it isn't left behind to be saved a second time. */
  const split = () => {
    const params = {
      ...(value > 0 ? { amount: draft.amount } : null),
      ...(draft.note.trim() ? { title: draft.note.trim().slice(0, 150) } : null),
      ...(account ? { accountId: account.id } : null),
    };
    router.replace({ pathname: '/add/split', params });
    reset();
  };

  const closed = () => setPicking(null);
  const sheet =
    picking === 'date' ? (
      <DateSheet
        value={draft.date ?? today}
        onPick={(d) => patch({ date: d === today ? undefined : d })}
        onClosed={closed}
      />
    ) : picking === 'account' ? (
      <AccountSheet
        title={kind === 'expense' ? 'Paid from' : 'Received in'}
        value={account?.id}
        onPick={(a) => patch({ accountId: a.id })}
        onClosed={closed}
      />
    ) : picking === 'category' ? (
      <CategorySheet
        kind={kind}
        bookId={bookId}
        onSaved={(c) => patch({ [field]: c.id })}
        onClosed={closed}
      />
    ) : picking === 'client' ? (
      <ClientPicker
        value={client?.id}
        bookId={bookId}
        onPick={(c) => {
          setClientId(c?.id);
          patch({ clientId: c?.id });
        }}
        onClosed={closed}
      />
    ) : null;

  return {
    today,
    draft,
    patch,
    account,
    bookName: active.hasBusiness ? book?.name : undefined,
    isBusiness: book?.kind === 'business',
    category,
    client,
    offersClient: book?.kind === 'business' || clients.length > 0,
    /** What the client still has to pay. */
    due: client ? Math.max(0, clientStatus(client).pending) : 0,
    options: categoryOptions(offered),
    chooseCategory: (id: string) => patch({ [field]: id }),
    value,
    save,
    // The server's ids aren't known yet, so an entry could land in the wrong book
    pending:
      addExpense.isPending ||
      addIncome.isPending ||
      addRecurring.isPending ||
      (isApiMode && loading && !account) ||
      (!!clientId && clientsQuery.isPending),
    error,
    repeat,
    toggleRepeat: () => patch({ repeat: !repeat }),
    noteOpen,
    toggleNote,
    split,
    setPicking,
    sheet,
  };
}

type Entry = ReturnType<typeof useEntry>;

const saveLabel = (verb: string, e: Entry) =>
  [`${verb} ₹${formatAmountInput(e.draft.amount)}`, e.client?.name ?? e.category?.short]
    .filter(Boolean)
    .join(' · ');

/** Fills the screen. It only scrolls on a phone too short for all of it, or with very large text. */
function Frame({ sheet, children }: { sheet: ReactNode; children: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <SheetOver sheet={sheet}>
      <ScrollView
        style={{ backgroundColor: c.bg }}
        contentContainerStyle={[
          styles.frame,
          {
            paddingTop: insets.top + space[8],
            paddingBottom: Math.max(insets.bottom, space[20]),
            paddingHorizontal: layout.gutter,
          },
        ]}
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </SheetOver>
  );
}

/** Which book, account and day the entry goes in. Each opens its picker. */
function Pills({
  e,
  accountPrefix = '',
  children,
}: {
  e: Entry;
  accountPrefix?: string;
  children?: ReactNode;
}) {
  const pickAccount = () => (e.account ? e.setPicking('account') : router.push('/accounts/edit'));
  return (
    <View style={styles.pills}>
      {e.bookName ? (
        <EntryPill
          icon={e.isBusiness ? 'briefcase' : 'home'}
          label={e.bookName}
          accessibilityHint="Chooses the book and account"
          onPress={() => e.setPicking('account')}
        />
      ) : null}
      <EntryPill
        icon="card"
        label={e.account ? `${accountPrefix}${e.account.name}` : 'Add account'}
        chevron={!!e.account}
        accessibilityHint={e.account ? 'Chooses another account' : undefined}
        onPress={pickAccount}
      />
      <EntryPill
        icon="calendar"
        label={dateLabel(e.draft.date, e.today)}
        accessibilityHint="Chooses the date"
        onPress={() => e.setPicking('date')}
      />
      {children}
    </View>
  );
}

function Categories({ e }: { e: Entry }) {
  return (
    <ChipGroup
      wrap={false}
      options={e.options}
      selected={e.category ? [e.category.id] : []}
      onChange={([v]) => v && e.chooseCategory(v)}
      trailing={{ label: '+ New', onPress: () => e.setPicking('category') }}
    />
  );
}

function ErrorBanner({ children }: { children: string | null }) {
  return children ? (
    <Banner icon="alert" tone="error">
      {children}
    </Banner>
  ) : null;
}

export function AddExpenseScreen() {
  const e = useEntry('expense');
  const empty = e.value === 0;
  const onKey = (k: KeypadKey) => e.patch({ amount: pressKey(e.draft.amount, k) });

  return (
    <Frame sheet={e.sheet}>
      <EntryHeader kind="expense" />
      <View style={styles.center}>
        <AmountDisplay
          value={e.draft.amount}
          accessibilityLabel={`Amount ${formatAmountInput(e.draft.amount)} rupees`}
        />
        <Pills e={e} />
      </View>
      <Categories e={e} />
      {e.noteOpen ? (
        <TextField
          label="Note"
          maxLength={500}
          value={e.draft.note}
          onChangeText={(note) => e.patch({ note })}
          placeholder="What was it for?"
          autoFocus
        />
      ) : null}
      <View style={styles.extras}>
        <TextButton label={e.noteOpen ? '− Note' : '+ Note'} size="sm" onPress={e.toggleNote} />
        <TextButton label="+ Split" size="sm" onPress={e.split} />
        <TextButton label={e.repeat ? '✓ Every month' : '+ Repeat'} size="sm" onPress={e.toggleRepeat} />
      </View>
      <ErrorBanner>{e.error}</ErrorBanner>
      <Keypad onKey={onKey} />
      <Button
        label={empty ? 'Enter an amount' : saveLabel('Save', e)}
        disabled={empty}
        loading={e.pending}
        onPress={e.save}
      />
    </Frame>
  );
}

export function AddIncomeScreen() {
  const e = useEntry('income');
  const empty = e.value === 0;
  const onKey = (k: KeypadKey) => e.patch({ amount: pressKey(e.draft.amount, k) });

  return (
    <Frame sheet={e.sheet}>
      <EntryHeader kind="income" />
      <View style={styles.center}>
        <AmountDisplay
          value={e.draft.amount}
          tone="income"
          accessibilityLabel={`Amount plus ${formatAmountInput(e.draft.amount)} rupees`}
        />
        <Pills e={e} accountPrefix="To ">
          {e.offersClient ? (
            <EntryPill
              icon={e.client ? 'user' : undefined}
              label={e.client ? `From ${e.client.name}` : '+ Client'}
              chevron={!!e.client}
              accessibilityHint="Chooses the client who paid"
              onPress={() => e.setPicking('client')}
            />
          ) : null}
          {e.due > 0 && e.due !== e.value ? (
            <EntryPill
              label={`All ${inrExact(e.due)}`}
              accessibilityHint="Enters everything they still have to pay"
              onPress={() => e.patch({ amount: String(e.due) })}
            />
          ) : null}
          <EntryPill label={e.noteOpen ? '− Note' : '+ Note'} onPress={e.toggleNote} />
          {e.client ? null : (
            <EntryPill label={e.repeat ? '✓ Every month' : '+ Repeat'} onPress={e.toggleRepeat} />
          )}
        </Pills>
      </View>
      <Categories e={e} />
      {e.noteOpen ? (
        <TextField
          label="Note"
          maxLength={500}
          value={e.draft.note}
          onChangeText={(note) => e.patch({ note })}
          autoFocus
        />
      ) : null}
      <ErrorBanner>{e.error}</ErrorBanner>
      <Keypad onKey={onKey} />
      <Button
        label={empty ? 'Enter an amount' : saveLabel('Add', e)}
        disabled={empty}
        loading={e.pending}
        onPress={e.save}
      />
    </Frame>
  );
}

const styles = StyleSheet.create({
  frame: { flexGrow: 1, gap: space[14] },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: space[14], minHeight: 140 },
  pills: { flexDirection: 'row', gap: space[8], flexWrap: 'wrap', justifyContent: 'center' },
  extras: { flexDirection: 'row', gap: space[16], flexWrap: 'wrap' },
});
