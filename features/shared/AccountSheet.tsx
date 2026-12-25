// Account picker for an entry: the open accounts of every book, listed by book.
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Icon, IconTile, ListCard, ListRow, RowAmount, SectionLabel, Sheet, useSheet } from '@/components';
import { useAccounts } from '@/data/queries';
import { ACCOUNT_ICON, accountSubtitle } from '@/features/accounts/describe';
import { iconSize, space } from '@/theme';
import type { Account, ID } from '@/types/domain';
import { bookOf } from '@/utils/categories';
import { inr } from '@/utils/format';
import { useActiveBook } from './hooks';

interface AccountSheetProps {
  title: string;
  value?: ID;
  onPick: (account: Account) => void;
  onClosed: () => void;
}

function Body({ value, onPick }: Pick<AccountSheetProps, 'value' | 'onPick'>) {
  const router = useRouter();
  const { close } = useSheet();
  const { books, hasBusiness } = useActiveBook();
  const live = (useAccounts().data ?? []).filter((a) => !a.archived);
  const groups = books
    .map((b) => ({ book: b, accounts: live.filter((a) => bookOf(a) === b.id) }))
    .filter((g) => g.accounts.length > 0);

  return (
    <>
      {groups.map(({ book, accounts }) => (
        <View key={book.id} style={styles.group}>
          {hasBusiness ? <SectionLabel>{book.name}</SectionLabel> : null}
          <ListCard>
            {accounts.map((a) => (
              <ListRow
                key={a.id}
                leading={<IconTile icon={ACCOUNT_ICON[a.type]} size="sm" />}
                title={a.name}
                subtitle={accountSubtitle(a)}
                pad={10}
                trailing={
                  <View style={styles.trailing}>
                    <RowAmount value={inr(a.balance)} color={a.balance < 0 ? 'expense' : 'ink'} />
                    {a.id === value ? <Icon name="check" size={iconSize.lg} color="primary" /> : null}
                  </View>
                }
                accessibilityLabel={[
                  a.name,
                  hasBusiness ? book.name : '',
                  inr(a.balance),
                  a.id === value ? 'selected' : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
                onPress={() => {
                  onPick(a);
                  close();
                }}
              />
            ))}
          </ListCard>
        </View>
      ))}
      <ListCard>
        <ListRow
          leading={<IconTile icon="plus" size="sm" tone="primary" />}
          title="Add account"
          pad={10}
          onPress={() => close(() => router.push('/accounts/edit'))}
        />
      </ListCard>
    </>
  );
}

export function AccountSheet({ title, onClosed, ...body }: AccountSheetProps) {
  return (
    <Sheet title={title} label={title} onClosed={onClosed} scroll>
      <Body {...body} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[10] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space[10] },
});
