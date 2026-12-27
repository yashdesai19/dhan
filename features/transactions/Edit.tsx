// Edit any entry: everything about an expense or income, or a transfer's two ends.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import {
  AmountInput,
  Banner,
  Button,
  ChipGroup,
  EmptyState,
  ListCard,
  Screen,
  SectionLabel,
  SegmentedControl,
  SelectRow,
  SheetOver,
  StickyFooter,
  Text,
  TextButton,
  TextField,
  TopBar,
} from '@/components';
import { useClients, useUpdateTransaction } from '@/data/queries';
import { ClientPicker } from '@/features/clients/ClientSheet';
import { AccountSheet } from '@/features/shared/AccountSheet';
import { CategorySheet } from '@/features/shared/CategorySheet';
import { DateSheet } from '@/features/shared/DateSheet';
import { useActiveBook, useMoneyData, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Account, Category, Client, ID, ISODate, Transaction } from '@/types/domain';
import { PERSONAL_BOOK_ID } from '@/utils/books';
import { bookOf, categoriesOf, categoryOptions, isAutoTitle, sameCategoryIn } from '@/utils/categories';
import { dayLabel, time12 } from '@/utils/dates';
import { transactionTitle } from '@/utils/describe';
import { amountValue, cleanAmount } from '@/utils/keypad';

interface Form {
  type: 'expense' | 'income' | 'transfer';
  amount: string;
  title: string;
  /** The title is just the client's or category's name, not one the user wrote, so it follows them. */
  autoTitle: boolean;
  clientId?: ID;
  categoryId?: ID;
  accountId?: ID;
  toAccountId?: ID;
  date: ISODate;
  note: string;
}

type Picker = 'account' | 'to' | 'date' | 'category' | 'client';

interface EditFormProps {
  t: Transaction;
  accounts: Account[];
  categories: Category[];
  clients: Client[];
}

function EditForm({ t, accounts, categories, clients }: EditFormProps) {
  const router = useRouter();
  const { today } = useToday();
  const { books, hasBusiness } = useActiveBook();
  const update = useUpdateTransaction();
  const show = useToastStore((s) => s.show);
  const original = categories.find((c) => c.id === t.categoryId);
  const [form, setForm] = useState<Form>({
    type: t.type === 'income' || t.type === 'transfer' ? t.type : 'expense',
    amount: cleanAmount(String(t.amount)),
    title: t.title,
    autoTitle: isAutoTitle(t.title, original) || t.title === clients.find((c) => c.id === t.clientId)?.name,
    clientId: t.clientId,
    categoryId: t.categoryId,
    accountId: t.accountId,
    toAccountId: t.toAccountId,
    date: t.date,
    note: t.note ?? '',
  });
  const [picking, setPicking] = useState<Picker | null>(null);
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));

  const isTransfer = form.type === 'transfer';
  const kind = form.type === 'income' ? 'income' : 'expense';
  const account = accounts.find((a) => a.id === form.accountId);
  const to = accounts.find((a) => a.id === form.toAccountId);
  const bookWith = (id?: ID) => {
    const a = accounts.find((x) => x.id === id);
    return a ? bookOf(a) : PERSONAL_BOOK_ID;
  };
  const bookId = bookWith(form.accountId);
  const offered = categoriesOf(categories, bookId, kind);
  // The category it already has stays on offer in its own book, even if it was removed since
  const own = original?.kind === kind && bookId === bookWith(t.accountId) ? original : undefined;
  const choices = own && !offered.includes(own) ? [own, ...offered] : offered;
  const category = choices.find((c) => c.id === form.categoryId);
  const clientFor = (type: Form['type']) =>
    type === 'income' ? clients.find((c) => c.id === form.clientId) : undefined;
  const client = clientFor(form.type);
  const offersClient =
    !!client ||
    (kind === 'income' &&
      (books.find((b) => b.id === bookId)?.kind === 'business' || clients.some((c) => !c.removed)));

  const chooseCategory = (c: Category) =>
    patch({ categoryId: c.id, ...(form.autoTitle && !client ? { title: c.short } : null) });
  const chooseClient = (c?: Client) =>
    patch({ clientId: c?.id, ...(form.autoTitle ? { title: c?.name ?? category?.short ?? '' } : null) });

  /** Another type or book has its own categories: keep the one of the same name, or ask for one. */
  const move = (next: Partial<Pick<Form, 'type' | 'accountId'>>) => {
    const { type, accountId } = { ...form, ...next };
    const book = bookWith(accountId);
    const back = original?.kind === type && book === bookWith(t.accountId) ? original : undefined;
    const same =
      type === 'transfer' ? undefined : (sameCategoryIn(categories, form.categoryId, book, type) ?? back);
    const title = clientFor(type)?.name ?? same?.short;
    patch({ ...next, categoryId: same?.id, ...(title && form.autoTitle ? { title } : null) });
  };

  const save = () => {
    setError(null);
    const amount = amountValue(form.amount);
    if (!(amount > 0)) return setError('Enter an amount.');
    if (isTransfer && form.accountId === form.toAccountId) {
      return setError('Pick two different accounts.');
    }
    const moved = form.type !== t.type || bookId !== bookWith(t.accountId);
    if (!isTransfer && !category && (t.categoryId || moved)) return setError('Choose a category.');

    const common = {
      amount,
      accountId: form.accountId,
      date: form.date,
      note: form.note.trim() || undefined,
    };
    const ends = { accountId: form.accountId, toAccountId: form.toAccountId };
    update.mutate(
      {
        id: t.id,
        patch: isTransfer
          ? { ...common, ...ends, title: transactionTitle({ ...t, ...ends }, accounts) }
          : {
              ...common,
              type: form.type,
              categoryId: category?.id,
              clientId: client?.id,
              title:
                form.title.trim() ||
                client?.name ||
                category?.short ||
                (kind === 'income' ? 'Income' : 'Expense'),
            },
      },
      {
        onSuccess: () => {
          router.back();
          show({ message: 'Changes saved', placement: 'bottom' });
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  const closed = () => setPicking(null);
  const sheet =
    picking === 'date' ? (
      <DateSheet value={form.date} onPick={(date) => patch({ date })} onClosed={closed} />
    ) : picking === 'category' ? (
      <CategorySheet kind={kind} bookId={bookId} onSaved={chooseCategory} onClosed={closed} />
    ) : picking === 'client' ? (
      <ClientPicker value={client?.id} bookId={bookId} onPick={chooseClient} onClosed={closed} />
    ) : picking === 'to' ? (
      <AccountSheet
        title="Moved to"
        value={form.toAccountId}
        onPick={(a) => patch({ toAccountId: a.id })}
        onClosed={closed}
      />
    ) : picking === 'account' ? (
      <AccountSheet
        title={isTransfer ? 'Moved from' : kind === 'income' ? 'Received in' : 'Paid from'}
        value={form.accountId}
        onPick={(a) => (isTransfer ? patch({ accountId: a.id }) : move({ accountId: a.id }))}
        onClosed={closed}
      />
    ) : null;

  const dateRow = (
    <SelectRow
      label="Date"
      value={`${dayLabel(form.date, today)}${t.time && form.date === t.date ? `, ${time12(t.time)}` : ''}`}
      icon="calendar"
      onPress={() => setPicking('date')}
    />
  );

  return (
    <SheetOver sheet={sheet}>
      <Screen
        bottom="footer"
        gap={space[20]}
        keyboard
        overlay={
          <StickyFooter>
            <Button label="Save changes" onPress={save} loading={update.isPending} />
          </StickyFooter>
        }
      >
        <TopBar
          variant="modal"
          title={isTransfer ? 'Edit transfer' : kind === 'income' ? 'Edit income' : 'Edit expense'}
          backLabel="Cancel"
          trailing={<TextButton label="Save" onPress={save} />}
        />
        {isTransfer ? null : (
          <SegmentedControl
            accessibilityLabel="Entry type"
            value={kind}
            onChange={(type) => type !== kind && move({ type })}
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
            ]}
          />
        )}
        <View style={styles.amount}>
          <Text variant="meta" color="muted">
            Amount
          </Text>
          <AmountInput
            centered
            accessibilityLabel="Amount"
            value={form.amount}
            onChange={(amount) => patch({ amount })}
          />
        </View>
        {isTransfer ? (
          <ListCard>
            <SelectRow
              label="From"
              value={account?.name ?? ''}
              icon="bank"
              onPress={() => setPicking('account')}
            />
            <SelectRow label="To" value={to?.name ?? ''} icon="cash" onPress={() => setPicking('to')} />
            {dateRow}
          </ListCard>
        ) : (
          <>
            <TextField
              label={kind === 'income' ? 'Source' : 'Merchant'}
              value={form.title}
              onChangeText={(title) => patch({ title, autoTitle: !title.trim() })}
              placeholder={client?.name ?? category?.short}
            />
            <View style={styles.gap10}>
              <SectionLabel>{kind === 'income' ? 'Income source' : 'Category'}</SectionLabel>
              <ChipGroup
                wrap={false}
                options={categoryOptions(choices)}
                selected={category ? [category.id] : []}
                onChange={([id]) => {
                  const c = choices.find((x) => x.id === id);
                  if (c) chooseCategory(c);
                }}
                trailing={{ label: '+ New', onPress: () => setPicking('category') }}
              />
            </View>
            <ListCard>
              {hasBusiness ? (
                <SelectRow
                  label="Book"
                  value={books.find((b) => b.id === bookId)?.name ?? ''}
                  icon={bookId === PERSONAL_BOOK_ID ? 'home' : 'briefcase'}
                  onPress={() => setPicking('account')}
                />
              ) : null}
              <SelectRow
                label="Account"
                value={account?.name ?? ''}
                icon="bank"
                onPress={() => setPicking('account')}
              />
              {offersClient ? (
                <SelectRow
                  label="Client"
                  value={client?.name ?? 'None'}
                  icon="user"
                  onPress={() => setPicking('client')}
                />
              ) : null}
              {dateRow}
            </ListCard>
          </>
        )}
        <TextField
          label="Note"
          value={form.note}
          onChangeText={(note) => patch({ note })}
          placeholder="Add a note"
        />
        {error ? (
          <Banner icon="alert" tone="error">
            {error}
          </Banner>
        ) : null}
      </Screen>
    </SheetOver>
  );
}

export function EditTransactionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { accounts, categories, transactions, loading: loadingMoney, error, refetch } = useMoneyData('all');
  const clients = useClients();
  const loading = loadingMoney || clients.isPending;
  const t = transactions.find((x) => x.id === id);
  // A group expense is changed in its group, which works out everyone's share
  if (loading || !t || t.type === 'split')
    return (
      <Screen>
        <TopBar variant="modal" title="Edit" />
        {loading ? null : error ? (
          <LoadError what="this entry" onRetry={() => void refetch()} />
        ) : t ? (
          <EmptyState
            icon="users"
            title="This is a group expense"
            body="Change it from its group, so everyone’s share stays right."
          />
        ) : (
          <EmptyState icon="receipt" title="Entry not found" body="It may have been deleted." />
        )}
      </Screen>
    );
  return (
    <EditForm key={t.id} t={t} accounts={accounts} categories={categories} clients={clients.data ?? []} />
  );
}

const styles = StyleSheet.create({
  amount: { alignItems: 'center', gap: space[6], paddingVertical: space[8] },
  gap10: { gap: space[10] },
});
