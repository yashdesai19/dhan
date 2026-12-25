import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import {
  Banner,
  Button,
  EmptyState,
  IconButton,
  IconTile,
  ListCard,
  Money,
  Pill,
  ProgressBar,
  Screen,
  Skeleton,
  Text,
  TopBar,
  Touchable,
} from '@/components';
import { useGoals } from '@/data/queries';
import { useToday } from '@/features/shared/hooks';
import { LoadError } from '@/features/shared/LoadError';
import { space } from '@/theme';
import { fullDate, monthShortYear } from '@/utils/dates';
import { inr, plural } from '@/utils/format';
import { goalProgress, goalsTotals } from '@/utils/goals';

export function GoalsScreen() {
  const router = useRouter();
  const { today } = useToday();
  const goals = useGoals();

  const rows = useMemo(
    () => (goals.data ?? []).map((g) => ({ g, p: goalProgress(g, today) })),
    [goals.data, today],
  );
  const totals = goalsTotals(goals.data ?? []);
  const behind = rows.find((r) => r.p.status === 'behind');

  if (goals.isLoadingError) {
    return (
      <Screen gap={space[22]}>
        <TopBar title="Goals" />
        <LoadError what="your goals" onRetry={() => void goals.refetch()} />
      </Screen>
    );
  }

  return (
    <Screen gap={space[22]}>
      <TopBar
        title="Goals"
        trailing={
          <IconButton icon="plus" accessibilityLabel="New goal" onPress={() => router.push('/goals/new')} />
        }
      />
      <View style={styles.gap6}>
        <Text variant="small" color="muted">
          {`Saved across ${plural(totals.count, 'goal', 'goals')}`}
        </Text>
        {goals.isPending ? <Skeleton width={200} height={56} /> : <Money amount={totals.saved} size="hero" />}
        <Text variant="meta" color="muted">{`${inr(totals.left)} still to go`}</Text>
      </View>
      {goals.isPending ? null : rows.length === 0 ? (
        <EmptyState
          icon="target"
          title="No goals yet"
          body="Pick something you’re saving for. DHAN works out what to put aside each month."
        />
      ) : (
        <ListCard>
          {rows.map(({ g, p }) => {
            // Near-term goals show the exact date; long ones show month and year (canvas).
            const by = p.monthsLeft > 12 ? monthShortYear(g.targetDate) : fullDate(g.targetDate);
            return (
              <Touchable
                key={g.id}
                onPress={() => router.push(`/goals/${g.id}`)}
                accessibilityLabel={`${g.name}, ${inr(p.saved)} of ${inr(g.target)}, ${p.pct} percent, ${p.pill}`}
                style={styles.goal}
              >
                <View style={styles.head}>
                  <IconTile icon={g.icon} />
                  <View style={styles.grow}>
                    <Text variant="body" weight="medium">
                      {g.name}
                    </Text>
                    <Text variant="meta" color="muted">{`By ${by}`}</Text>
                  </View>
                  <Pill
                    label={p.pill}
                    tone={p.status === 'behind' ? 'warn' : p.pill === 'On track' ? 'income' : 'neutral'}
                  />
                </View>
                <ProgressBar value={p.pct} height={8} />
                <View style={styles.between}>
                  <Text variant="meta" color="muted" tabular>
                    <Text variant="meta" weight="semibold" tabular>
                      {inr(p.saved)}
                    </Text>
                    {` of ${inr(g.target)}`}
                  </Text>
                  <Text variant="meta" color="muted" tabular>{`${p.pct}%`}</Text>
                </View>
              </Touchable>
            );
          })}
        </ListCard>
      )}
      {behind ? (
        <Banner icon="sparkle">
          {behind.p.overdue
            ? `${behind.g.name} was planned for ${fullDate(behind.g.targetDate)}. ${inr(behind.p.left)} to go.`
            : `${behind.g.name} is behind. Saving about ${inr(behind.p.monthly)} a month gets you there by ${fullDate(behind.g.targetDate)}.`}
        </Banner>
      ) : null}
      <Button label="+ New goal" kind="dashed" size="md" onPress={() => router.push('/goals/new')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap6: { gap: space[6] },
  goal: { gap: space[10], paddingVertical: space[16] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  grow: { flex: 1, gap: 2 },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
});
