import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { remind } from './remind';

import {
  Avatar,
  AvatarStack,
  Button,
  EmptyState,
  IconTile,
  ListCard,
  ListRow,
  Money,
  RowAmount,
  Screen,
  SectionHeader,
  SegmentedControl,
  SheetOver,
  SmallButton,
  StickyFooter,
  Text,
  TopBar,
} from '@/components';
import { LoadError } from '@/features/shared/LoadError';
import { space } from '@/theme';
import type { GroupExpense } from '@/types/domain';
import { inr, plural } from '@/utils/format';
import { myShareOf } from '@/utils/splits';
import { AddMemberSheet, GroupExpenseSheet } from './GroupSheets';
import { ME, useSplits } from './useSplits';

type Tab = 'expenses' | 'balances' | 'members';

export function GroupDetailScreen() {
  const router = useRouter();
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const s = useSplits();
  const [tab, setTab] = useState<Tab>('balances');
  const [open, setOpen] = useState<GroupExpense | 'member' | null>(null);
  const g = s.groups.find((x) => x.id === groupId);

  if (!g) {
    return (
      <Screen>
        <TopBar title="Group" />
        {s.loading ? null : s.failed ? (
          <LoadError what="this group" onRetry={s.refetch} />
        ) : (
          <EmptyState icon="users" title="Group not found" body="It may have been removed." />
        )}
      </Screen>
    );
  }

  const pos = s.groupPos(g.id);
  const ex = s.expenses.filter((e) => e.groupId === g.id).sort((a, b) => b.date.localeCompare(a.date));
  const total = ex.reduce((sum, e) => sum + e.amount, 0);
  const members = g.memberIds.map(s.person);
  const balances = Object.entries(pos.byPerson).filter(([, v]) => v !== 0);
  const closeSheet = () => setOpen(null);
  const sheet =
    open === 'member' ? (
      <AddMemberSheet group={g} onClosed={closeSheet} />
    ) : open ? (
      <GroupExpenseSheet expense={open} onClosed={closeSheet} />
    ) : null;

  const expenses = !ex.length ? (
    <Text variant="small" color="muted">
      No expenses yet. Add the first one below.
    </Text>
  ) : (
    <ListCard>
      {ex.map((e) => {
        const mine = myShareOf(e, ME);
        const payer = e.paidBy === ME ? 'You' : s.person(e.paidBy).name;
        return (
          <ListRow
            key={e.id}
            leading={<IconTile icon={e.icon} />}
            title={e.title}
            subtitle={`${payer} paid ${inr(e.amount)}`}
            onPress={() => setOpen(e)}
            accessibilityHint="Shows everyone’s share"
            trailing={
              mine.kind === 'none' ? (
                <RowAmount value="not involved" color="muted" weight="medium" />
              ) : (
                <View style={styles.right}>
                  <Text variant="caption" color="muted">
                    {mine.kind === 'lent' ? 'you lent' : 'you borrowed'}
                  </Text>
                  <Text
                    variant="body"
                    weight="semibold"
                    tabular
                    color={mine.kind === 'lent' ? 'income' : 'expense'}
                  >
                    {inr(mine.amount)}
                  </Text>
                </View>
              )
            }
          />
        );
      })}
    </ListCard>
  );

  return (
    <SheetOver sheet={sheet}>
      <Screen
        bottom="footer"
        gap={space[18]}
        overlay={
          <StickyFooter>
            <Button
              label="Add group expense"
              icon="plus"
              onPress={() => router.push({ pathname: '/add/split', params: { groupId: g.id } })}
            />
          </StickyFooter>
        }
      >
        <TopBar title={g.name} />
        <View style={styles.meta}>
          <AvatarStack
            size="md"
            people={members.map((m) => ({ initials: m.initials, tone: m.avatarTone }))}
          />
          <Text variant="small" color="muted" style={styles.grow}>
            {`${plural(g.memberIds.length, 'member', 'members')} · ${plural(ex.length, 'expense', 'expenses')} · ${inr(total)} total`}
          </Text>
        </View>
        <View style={styles.gap4}>
          <Text variant="small" color="muted">
            {pos.net >= 0 ? 'In this group, you get back' : 'In this group, you owe'}
          </Text>
          <Money amount={Math.abs(pos.net)} size="md" color={pos.net >= 0 ? 'income' : 'expense'} />
        </View>
        <SegmentedControl
          accessibilityLabel="Group view"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'expenses', label: 'Expenses' },
            { value: 'balances', label: 'Balances' },
            { value: 'members', label: 'Members' },
          ]}
        />
        {tab === 'members' ? (
          <>
            <ListCard>
              {members.map((m) => (
                <ListRow
                  key={m.id}
                  leading={<Avatar initials={m.initials} tone={m.avatarTone} />}
                  title={m.id === ME ? 'You' : m.name}
                  subtitle={m.id === g.createdBy ? 'Group creator' : 'Member'}
                />
              ))}
            </ListCard>
            {g.createdBy === ME ? (
              <Button
                label="Add a member"
                kind="dashed"
                size="md"
                icon="plus"
                onPress={() => setOpen('member')}
              />
            ) : null}
          </>
        ) : tab === 'expenses' ? (
          expenses
        ) : (
          <>
            {balances.length ? (
              <ListCard>
                {balances.map(([id, v]) => {
                  const p = s.person(id);
                  return (
                    <ListRow
                      key={id}
                      leading={<Avatar initials={p.initials} tone={p.avatarTone} />}
                      title={p.name}
                      subtitle={v > 0 ? 'owes you' : 'you owe'}
                      onPress={() => router.push(`/splits/settle/${id}`)}
                      accessibilityHint={v > 0 ? 'Record a payment from them' : 'Settle up'}
                      trailing={
                        <View style={styles.balance}>
                          <RowAmount value={inr(Math.abs(v))} color={v > 0 ? 'income' : 'expense'} />
                          {v > 0 ? (
                            <SmallButton
                              label="Remind"
                              accessibilityHint={`Share a reminder with ${p.name}`}
                              onPress={() => remind(p.name, v, g.name)}
                            />
                          ) : (
                            <SmallButton
                              label="Settle"
                              kind="primary"
                              onPress={() => router.push(`/splits/settle/${id}`)}
                            />
                          )}
                        </View>
                      }
                    />
                  );
                })}
              </ListCard>
            ) : ex.length ? (
              <Text variant="small" color="muted">
                You’re all settled up in this group.
              </Text>
            ) : null}
            <SectionHeader title="Expenses" />
            {expenses}
          </>
        )}
      </Screen>
    </SheetOver>
  );
}

const styles = StyleSheet.create({
  meta: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  grow: { flex: 1 },
  gap4: { gap: space[4] },
  right: { alignItems: 'flex-end', gap: 2 },
  balance: { flexDirection: 'row', alignItems: 'center', gap: space[10] },
});
