import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  Banner,
  Button,
  ChipGroup,
  EmptyState,
  Icon,
  ListCard,
  Screen,
  SectionHeader,
  SectionLabel,
  Text,
  TextButton,
  Touchable,
  TransactionRow,
} from '@/components';
import { useAddRecentSearch, useRecentSearches } from '@/data/queries';
import { useMoneyData, useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { fonts, iconSize, radius, size, space, textVariants, useColors } from '@/theme';
import { dayLabel } from '@/utils/dates';
import { describeTransaction, transactionTitle } from '@/utils/describe';
import { inr, percent, plural } from '@/utils/format';
import { categoryTotals, merchantTotal, sortNewestFirst, totalsOf } from '@/utils/summary';

/** How many results are listed at a time: a word like "food" can match years of entries. */
const PAGE = 50;

export function SearchScreen() {
  const c = useColors();
  const router = useRouter();
  const { today, month } = useToday();
  const money = useMoneyData();
  const recent = useRecentSearches().data ?? [];
  const remember = useAddRecentSearch();
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  const term = q.trim();

  const search = (text: string) => {
    setQ(text);
    setShown(PAGE);
  };

  const results = useMemo(() => {
    const wanted = term.toLowerCase();
    if (!wanted) return [];
    return sortNewestFirst(
      money.transactions.filter((t) => {
        const cat = money.categories.find((x) => x.id === t.categoryId)?.name ?? '';
        const acct = money.accounts.find((x) => x.id === t.accountId)?.name ?? '';
        const title = transactionTitle(t, money.allAccounts);
        return [title, t.note ?? '', t.detail ?? '', cat, acct].some((s) => s.toLowerCase().includes(wanted));
      }),
    );
  }, [term, money.transactions, money.categories, money.accounts, money.allAccounts]);

  const total = totalsOf(results).spent;
  /** Only when every result is one merchant: its part of this month's spending in its category. */
  const insight = useMemo(() => {
    const first = results[0];
    if (!first || first.type !== 'expense' || !first.categoryId) return null;
    const same = results.every((t) => t.title === first.title && t.categoryId === first.categoryId);
    const cat = money.categories.find((x) => x.id === first.categoryId);
    const inCategory = categoryTotals(money.transactions, month)[first.categoryId] ?? 0;
    const here = merchantTotal(results, month, first.title);
    if (!same || !cat || here === 0 || inCategory === 0) return null;
    return `${first.title} is ${percent(here, inCategory)}% of your ${cat.short.toLowerCase()} spending this month.`;
  }, [results, money.transactions, money.categories, month]);

  return (
    <Screen top="tab" gap={space[20]} keyboard>
      <View style={styles.top}>
        <View style={[styles.field, { borderColor: c.primary, backgroundColor: c.surface }]}>
          <Icon name="search" size={iconSize.lg} color="muted" />
          <TextInput
            accessibilityLabel="Search transactions"
            value={q}
            onChangeText={search}
            onSubmitEditing={() => term && remember.mutate(term)}
            placeholder="Search merchants, notes, categories"
            placeholderTextColor={c.faint}
            returnKeyType="search"
            autoFocus
            autoCorrect={false}
            selectionColor={c.primary}
            style={[styles.input, { color: c.ink }]}
          />
          {q ? (
            <Touchable accessibilityLabel="Clear search" onPress={() => search('')} style={styles.clear}>
              <View style={[styles.clearDot, { backgroundColor: c.soft }]}>
                <Icon name="close" size={iconSize.xs} color="muted" strokeWidth={2.4} />
              </View>
            </Touchable>
          ) : null}
        </View>
        <TextButton label="Cancel" onPress={() => router.back()} />
      </View>

      {!term ? (
        recent.length > 0 ? (
          <View style={styles.gap10}>
            <SectionLabel>Recent</SectionLabel>
            <ChipGroup
              options={recent.map((r) => ({ value: r, label: r }))}
              selected={[]}
              onChange={([v]) => v && search(v)}
            />
          </View>
        ) : null
      ) : money.error ? (
        <LoadError what="your transactions" onRetry={() => void money.refetch()} />
      ) : money.loading ? (
        <Text variant="small" color="muted">
          Loading your transactions…
        </Text>
      ) : results.length === 0 ? (
        <EmptyState
          icon="search"
          title={`No results for “${term}”`}
          body="Try a merchant name, a category like Food, or an account."
        />
      ) : (
        <>
          <View style={styles.between}>
            <SectionHeader title={plural(results.length, 'result', 'results')} />
            {total > 0 ? (
              <Text variant="small" color="muted" tabular>
                {`${inr(total)} spent`}
              </Text>
            ) : null}
          </View>
          <ListCard>
            {results.slice(0, shown).map((t) => {
              const v = describeTransaction(t, money.categories, money.allAccounts, { today });
              const acct = money.allAccounts.find((a) => a.id === t.accountId)?.name;
              return (
                <TransactionRow
                  key={t.id}
                  view={{ ...v, subtitle: [dayLabel(t.date, today), acct].filter(Boolean).join(' · ') }}
                  onPress={() => {
                    remember.mutate(term);
                    router.push(`/transactions/${t.id}`);
                  }}
                />
              );
            })}
          </ListCard>
          {results.length > shown ? (
            <Button
              label={`Show ${Math.min(PAGE, results.length - shown)} more`}
              kind="secondary"
              size="sm"
              onPress={() => setShown(shown + PAGE)}
            />
          ) : null}
          {insight ? <Banner icon="sparkle">{insight}</Banner> : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    height: size.touch,
    borderRadius: radius.field,
    borderWidth: 2,
    paddingLeft: space[12],
  },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: textVariants.bodyLg.fontSize, padding: 0 },
  clear: { width: size.touch, height: size.touch, alignItems: 'center', justifyContent: 'center' },
  clearDot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  gap10: { gap: space[10] },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
});
