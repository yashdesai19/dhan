import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import Constants from 'expo-constants';

import {
  IconTile,
  ListCard,
  ListRow,
  Screen,
  SectionLabel,
  SegmentedControl,
  SelectRow,
  Text,
  Toggle,
  TopBar,
} from '@/components';
import { LEGAL_URL } from '@/data/api/config';
import { appLockAvailable, usePrefsStore, type ThemePref } from '@/store/prefs';
import { space } from '@/theme';

function ToggleRow({
  title,
  body,
  value,
  onChange,
}: {
  title: string;
  body: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.grow}>
        <Text variant="body" weight="medium">
          {title}
        </Text>
        <Text variant="meta" color="muted">
          {body}
        </Text>
      </View>
      <Toggle value={value} onChange={onChange} accessibilityLabel={title} />
    </View>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.gap10}>
      <SectionLabel>{label}</SectionLabel>
      <ListCard>{children}</ListCard>
    </View>
  );
}

export function SettingsScreen() {
  const router = useRouter();
  const p = usePrefsStore();

  return (
    <Screen gap={space[20]}>
      <TopBar title="Settings" />
      <Group label="Security">
        <ListRow
          leading={<IconTile icon="lock" size="sm" />}
          title={appLockAvailable ? 'Security and app lock' : 'Security'}
          subtitle={
            !appLockAvailable ? 'Account and devices' : p.appLock ? 'App lock is on' : 'App lock is off'
          }
          chevron
          onPress={() => router.push('/settings/security')}
        />
      </Group>
      <Group label="Appearance">
        <View style={styles.block}>
          <Text variant="body" weight="medium">
            Theme
          </Text>
          <SegmentedControl<ThemePref>
            accessibilityLabel="Theme"
            value={p.theme}
            onChange={(v) => p.set('theme', v)}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </View>
        <ToggleRow
          title="Hide balances on open"
          body="Tap the balance to reveal it."
          value={p.hideBalances}
          onChange={(v) => p.set('hideBalances', v)}
        />
      </Group>
      <Group label="Region">
        <SelectRow label="Currency" value="₹ Indian Rupee" />
        <SelectRow label="Number format" value="1,00,000" />
        <SelectRow label="Week starts on" value="Monday" />
      </Group>
      <Group label="Money">
        <SelectRow label="Month starts on" value="1st" />
      </Group>
      <Group label="Data">
        <ListRow
          leading={<IconTile icon="download" size="sm" />}
          title="Export data"
          subtitle="PDF or Excel, any month and book"
          chevron
          onPress={() => router.push('/export')}
        />
        <ListRow
          leading={<IconTile icon="tag" size="sm" />}
          title="Categories"
          chevron
          onPress={() => router.push('/categories')}
        />
      </Group>
      <Group label="Legal">
        <ListRow
          title="Privacy policy"
          chevron
          pad={14}
          onPress={() => void Linking.openURL(`${LEGAL_URL}/privacy.html`)}
        />
        <ListRow
          title="Terms of use"
          chevron
          pad={14}
          onPress={() => void Linking.openURL(`${LEGAL_URL}/terms.html`)}
        />
      </Group>
      <Text variant="caption" color="muted" align="center">
        DHAN {Constants.expoConfig?.version ?? ''}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap10: { gap: space[10] },
  grow: { flex: 1, gap: 2 },
  block: { gap: space[10], paddingVertical: space[14] },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space[12], paddingVertical: space[14] },
});
