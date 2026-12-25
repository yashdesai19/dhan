import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Button,
  Card,
  ListCard,
  Logo,
  Money,
  Pill,
  ProgressBar,
  ProgressRing,
  SegmentedBar,
  Text,
  TextButton,
  TransactionRow,
} from '@/components';
import { useSessionStore } from '@/store/session';
import { layout, space, useColors } from '@/theme';
import { inr } from '@/utils/format';
import { BUDGET, ENTRIES, GOAL, SPENDING } from './sample';

const PAGES = [
  {
    head: 'Track every rupee',
    body: 'Add an expense in about three seconds. Cash, cards, UPI and wallets, all in one place.',
  },
  {
    head: 'See where it goes',
    body: 'Clear breakdowns show which categories take the most, month after month.',
  },
  {
    head: 'Take control',
    body: 'Budgets, goals and split bills that nudge you before things slip, not after.',
  },
] as const;

function PageVisual({ index }: { index: number }) {
  const page =
    index === 0 ? (
      <>
        <ListCard>
          {ENTRIES.map((e) => (
            <TransactionRow key={e.title} view={e} />
          ))}
        </ListCard>
        <View style={styles.center}>
          <Pill label="Saved in 3 taps" tone="primary" />
        </View>
      </>
    ) : index === 1 ? (
      <Card>
        <Text variant="meta" color="muted">
          This month’s spending
        </Text>
        <Money amount={SPENDING.total} size="sm" />
        <SegmentedBar slices={SPENDING.slices} height={14} legendMode="percent" />
      </Card>
    ) : (
      <>
        <Card>
          <View style={styles.between}>
            <Text variant="small">Food budget</Text>
            <Text variant="small" tabular>
              <Text variant="small" weight="semibold">
                {inr(BUDGET.spent)}
              </Text>
              <Text variant="small" color="muted">{` / ${inr(BUDGET.limit)}`}</Text>
            </Text>
          </View>
          <ProgressBar value={BUDGET.pct} height={8} />
          <View style={styles.between}>
            <Text variant="small">Transport</Text>
            <Text variant="small" color="warnText" tabular>
              {`${BUDGET.transportPct}%`}
            </Text>
          </View>
          <ProgressBar value={BUDGET.transportPct} tone="warn" height={8} />
        </Card>
        <Card>
          <View style={styles.ringRow}>
            <ProgressRing value={GOAL.pct} size={76} stroke={8} />
            <View style={styles.gap4}>
              <Text variant="section">{GOAL.name}</Text>
              <Text variant="small" color="muted">
                {`${inr(GOAL.saved)} of ${inr(GOAL.target)} · ${GOAL.pct}%`}
              </Text>
            </View>
          </View>
        </Card>
      </>
    );
  return <View style={styles.visual}>{page}</View>;
}

export function OnboardingScreen() {
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [page, setPage] = useState(0);
  const pager = useRef<ScrollView>(null);
  const complete = useSessionStore((s) => s.completeOnboarding);

  const goTo = (i: number) => {
    pager.current?.scrollTo({ x: i * width, animated: true });
    setPage(i);
  };
  const finish = (to: '/login' | '/sign-up') => {
    complete();
    router.replace(to);
  };
  const last = page === PAGES.length - 1;
  const p = PAGES[page] ?? PAGES[0];

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: c.bg,
          paddingTop: insets.top + space[8],
          paddingBottom: Math.max(insets.bottom, 34),
        },
      ]}
    >
      <View style={[styles.header, { paddingHorizontal: layout.gutterAuth }]}>
        <Logo size={32} radius={9} />
        {!last ? (
          <TextButton label="Skip" color="muted" onPress={() => finish('/login')} />
        ) : (
          <View style={styles.skipSpace} />
        )}
      </View>
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        style={styles.pager}
        onMomentumScrollEnd={(e) =>
          setPage(Math.round(e.nativeEvent.contentOffset.x / e.nativeEvent.layoutMeasurement.width))
        }
        accessibilityLabel={`Onboarding, page ${page + 1} of 3`}
      >
        {PAGES.map((_, i) => (
          <View key={i} style={[styles.page, { width, paddingHorizontal: layout.gutterAuth }]}>
            <PageVisual index={i} />
          </View>
        ))}
      </ScrollView>
      <View style={[styles.copy, { paddingHorizontal: layout.gutterAuth }]}>
        <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of 3`} accessible>
          {PAGES.map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                { width: i === page ? 18 : 6, backgroundColor: i === page ? c.primary : c.btnBorder },
              ]}
            />
          ))}
        </View>
        <Text variant="displayXl" accessibilityRole="header">
          {p.head}
        </Text>
        <Text variant="bodyLg" color="muted">
          {p.body}
        </Text>
      </View>
      <View style={[styles.actions, { paddingHorizontal: layout.gutterAuth }]}>
        {last ? (
          <>
            <Button label="Get started" onPress={() => finish('/sign-up')} />
            <View style={styles.center}>
              <TextButton label="I already have an account" onPress={() => finish('/login')} />
            </View>
          </>
        ) : (
          <>
            <Button label="Next" onPress={() => goTo(page + 1)} />
            <View style={styles.skipSpace} />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, gap: space[28] },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  skipSpace: { height: 44 },
  pager: { flexGrow: 1 },
  page: { justifyContent: 'center' },
  visual: { gap: space[12] },
  copy: { gap: space[14] },
  dots: { flexDirection: 'row', gap: space[6] },
  dot: { height: 6, borderRadius: 3 },
  actions: { gap: space[6] },
  center: { alignItems: 'center' },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ringRow: { flexDirection: 'row', alignItems: 'center', gap: space[16] },
  gap4: { gap: space[4] },
});
