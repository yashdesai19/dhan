// Add an account, or change anything about one.
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import {
  Banner,
  Button,
  ChipGroup,
  EmptyState,
  ListCard,
  ListRow,
  Screen,
  SectionLabel,
  Skeleton,
  StickyFooter,
  Text,
  TextField,
  Toggle,
  TopBar,
} from '@/components';
import { useUpsertAccount } from '@/data/queries';
import { useActiveBook, useMoneyData } from '@/features/shared/hooks';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Account, AccountType } from '@/types/domain';
import { ALL_BOOKS_ID, PERSONAL_BOOK_ID } from '@/utils/books';
import { bookOf } from '@/utils/categories';
import { rupeeText, rupeeValue } from '@/utils/keypad';
import { AccountTypeGrid } from './AccountTypeGrid';
import { TYPE_SUBTITLE } from './describe';

// Cash that was overspent is below zero, so the keyboard needs a minus as well
const SIGNED_KEYBOARD = Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric';

function AccountForm({ existing }: { existing?: Account }) {
  const router = useRouter();
  const active = useActiveBook();
  const upsert = useUpsertAccount();
  const show = useToastStore((s) => s.show);
  // As it was when the form opened: entries saved meanwhile move the real balance
  const [start] = useState(() => ({
    type: existing?.type,
    // A card's balance is what you owe, below zero
    balance: existing
      ? rupeeText(existing.type === 'credit' ? 0 - existing.balance : existing.balance, true)
      : '',
  }));
  const [bookId, setBookId] = useState(
    existing ? bookOf(existing) : active.id === ALL_BOOKS_ID ? PERSONAL_BOOK_ID : active.id,
  );
  const [type, setType] = useState<AccountType>(existing?.type ?? 'bank');
  const [name, setName] = useState(existing?.name ?? '');
  const [balance, setBalance] = useState(start.balance);
  const [creditLimit, setCreditLimit] = useState(
    existing?.creditLimit ? rupeeText(existing.creditLimit) : '',
  );
  const [dueDay, setDueDay] = useState(existing?.dueDay ? String(existing.dueDay) : '');
  const [last4, setLast4] = useState(existing?.last4 ?? '');
  const [include, setInclude] = useState(existing?.includeInTotal ?? true);
  const [error, setError] = useState<string | null>(null);
  const [dayError, setDayError] = useState<string | null>(null);

  const isCard = type === 'credit';
  const movedTo =
    existing && bookId !== bookOf(existing) ? active.books.find((b) => b.id === bookId)?.name : undefined;

  const save = () => {
    setError(null);
    setDayError(null);
    if (isCard && dueDay && !(Number(dueDay) >= 1 && Number(dueDay) <= 31)) {
      setDayError('Use a day from 1 to 31.');
      return;
    }
    const typed = !existing || balance !== start.balance || isCard !== (start.type === 'credit');
    const own = existing?.subtitle && existing.subtitle !== TYPE_SUBTITLE[existing.type];
    upsert.mutate(
      {
        id: existing?.id,
        name,
        type,
        subtitle: own ? existing.subtitle : TYPE_SUBTITLE[type],
        balance: typed ? rupeeValue(balance) * (isCard ? -1 : 1) || 0 : undefined,
        creditLimit: (isCard && rupeeValue(creditLimit)) || undefined,
        dueDay: (isCard && Number(dueDay)) || undefined,
        last4: last4 || undefined,
        includeInTotal: include,
        bookId: bookId === PERSONAL_BOOK_ID ? undefined : bookId,
      },
      {
        onSuccess: (a) => {
          router.back();
          show({ message: existing ? 'Account updated' : `${a.name} added`, placement: 'bottom' });
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    <Screen
      bottom="footer"
      gap={space[20]}
      keyboard
      overlay={
        <StickyFooter>
          <Button
            label={existing ? 'Save account' : 'Add account'}
            onPress={save}
            loading={upsert.isPending}
            disabled={!name.trim()}
          />
        </StickyFooter>
      }
    >
      <TopBar variant="modal" title={existing ? 'Edit account' : 'New account'} />
      {active.hasBusiness ? (
        <View style={styles.gap10}>
          <SectionLabel>Book</SectionLabel>
          <ChipGroup
            options={active.books.map((b) => ({ value: b.id, label: b.name }))}
            selected={[bookId]}
            onChange={([v]) => v && setBookId(v)}
          />
          {movedTo ? (
            <Text variant="meta" color="muted">
              {`Every entry in this account moves to ${movedTo} with it.`}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.gap10}>
        <SectionLabel>Type</SectionLabel>
        <AccountTypeGrid value={type} onChange={setType} />
      </View>
      <TextField label="Account name" value={name} onChangeText={setName} placeholder="HDFC Bank" />
      <TextField
        label={isCard ? 'Amount you owe' : 'Current balance'}
        value={balance}
        onChangeText={(v) => setBalance(rupeeText(v, true))}
        keyboardType={SIGNED_KEYBOARD}
        placeholder="₹0"
      />
      {isCard ? (
        <>
          <TextField
            label="Credit limit (optional)"
            value={creditLimit}
            onChangeText={(v) => setCreditLimit(rupeeText(v))}
            keyboardType="decimal-pad"
            placeholder="₹0"
          />
          <TextField
            label="Bill due day (optional)"
            value={dueDay}
            onChangeText={(v) => setDueDay(v.replace(/[^\d]/g, '').slice(0, 2))}
            keyboardType="number-pad"
            placeholder="12"
            hint="The day of the month your bill is due."
            error={dayError}
          />
        </>
      ) : null}
      <TextField
        label="Last 4 digits (optional)"
        value={last4}
        onChangeText={(v) => setLast4(v.replace(/[^\d]/g, '').slice(0, 4))}
        keyboardType="number-pad"
        hint="Helps you tell similar accounts apart."
      />
      <ListCard>
        <ListRow
          title="Include in total balance"
          subtitle="Turn off for money you don’t spend, like a PPF."
          trailing={
            <Toggle value={include} onChange={setInclude} accessibilityLabel="Include in total balance" />
          }
          pad={14}
        />
      </ListCard>
      {error ? (
        <Banner icon="alert" tone="error">
          {error}
        </Banner>
      ) : null}
    </Screen>
  );
}

export function EditAccountScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { accounts, loading } = useMoneyData('all');
  const existing = accounts.find((a) => a.id === id);
  if (!id) return <AccountForm />;
  if (existing) return <AccountForm key={existing.id} existing={existing} />;
  return (
    <Screen gap={space[20]}>
      <TopBar variant="modal" title="Edit account" />
      {loading ? (
        <Skeleton width="100%" height={320} />
      ) : (
        <EmptyState icon="bank" title="Account not found" body="It may have been removed." />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ gap10: { gap: space[10] } });
