// Sheets over a group: one of its expenses, and adding a member.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Avatar,
  Banner,
  Button,
  ConfirmSheet,
  ListCard,
  ListRow,
  Money,
  RowAmount,
  Sheet,
  Text,
  TextField,
  useSheet,
} from '@/components';
import { useAddGroupMember, useRemoveGroupExpense } from '@/data/queries';
import { useToday } from '@/features/shared/hooks';
import { useToastStore } from '@/store/ui';
import { space } from '@/theme';
import type { Group, GroupExpense } from '@/types/domain';
import { dayLabel } from '@/utils/dates';
import { inrExact } from '@/utils/format';
import { ME, useSplits } from './useSplits';

function ExpenseBody({ expense: e }: { expense: GroupExpense }) {
  const { close } = useSheet();
  const { today } = useToday();
  const s = useSplits();
  const remove = useRemoveGroupExpense();
  const show = useToastStore((x) => x.show);
  const [deleting, setDeleting] = useState(false);
  const mine = e.paidBy === ME;
  const payer = s.person(e.paidBy).name;
  const error = remove.error ? (
    <Banner icon="alert" tone="error">
      {remove.error.message}
    </Banner>
  ) : null;

  if (deleting) {
    return (
      <ConfirmSheet
        icon="trash"
        title="Delete this group expense?"
        body={`Nobody owes anything for “${e.title}” any more, and your payment of ${inrExact(e.amount)} goes back to the account it came from.`}
        confirmLabel="Delete for everyone"
        cancelLabel="Keep it"
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(e, {
            onSuccess: () =>
              close(() => show({ message: `${e.title} deleted for everyone`, placement: 'footer' })),
          })
        }
      >
        {error}
      </ConfirmSheet>
    );
  }

  return (
    <>
      <View style={styles.center}>
        <Money amount={e.amount} size="lg" />
        <Text variant="small" color="muted">
          {`${mine ? 'You' : payer} paid · ${dayLabel(e.date, today)}`}
        </Text>
      </View>
      <ListCard>
        {Object.entries(e.shares)
          .filter(([, share]) => share > 0)
          .map(([id, share]) => {
            const p = s.person(id);
            return (
              <ListRow
                key={id}
                pad={10}
                leading={<Avatar initials={p.initials} tone={p.avatarTone} />}
                title={id === ME ? 'You' : p.name}
                trailing={<RowAmount value={inrExact(share)} />}
              />
            );
          })}
      </ListCard>
      {mine ? (
        <Button label="Delete expense" kind="secondary" icon="trash" onPress={() => setDeleting(true)} />
      ) : (
        <Text variant="meta" color="muted" align="center">
          {`${payer} paid for this, so only ${payer} can delete it.`}
        </Text>
      )}
    </>
  );
}

/** Who had which share of one group expense. The one who paid can delete it. */
export function GroupExpenseSheet({ expense, onClosed }: { expense: GroupExpense; onClosed: () => void }) {
  return (
    <Sheet title={expense.title} label={`Group expense ${expense.title}`} onClosed={onClosed} scroll>
      <ExpenseBody expense={expense} />
    </Sheet>
  );
}

function MemberBody({ group }: { group: Group }) {
  const { close } = useSheet();
  const add = useAddGroupMember();
  const show = useToastStore((x) => x.show);
  const [email, setEmail] = useState('');
  return (
    <>
      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        placeholder="aman@example.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        hint="They need a DHAN account with this email."
        error={add.error?.message}
      />
      <Button
        label="Add to group"
        disabled={!email.trim()}
        loading={add.isPending}
        onPress={() =>
          add.mutate(
            { groupId: group.id, email: email.trim() },
            {
              onSuccess: () =>
                close(() =>
                  show({ message: `${email.trim()} is in ${group.name} now`, placement: 'footer' }),
                ),
            },
          )
        }
      />
    </>
  );
}

export function AddMemberSheet({ group, onClosed }: { group: Group; onClosed: () => void }) {
  return (
    <Sheet title="Add a member" label="Add a member" onClosed={onClosed}>
      <MemberBody group={group} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: space[6] },
});
