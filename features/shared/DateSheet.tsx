// Calendar for the date of an entry: any day up to today.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ChipGroup, Icon, IconButton, Sheet, Text, Touchable, useSheet } from '@/components';
import { iconSize, radius, size, space, useColors } from '@/theme';
import type { ISODate, MonthKey } from '@/types/domain';
import { addDays, fullDate, monthName, monthOf, monthRows, monthYear, shiftMonth } from '@/utils/dates';
import { useToday } from './hooks';

const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

interface DateSheetProps {
  value: ISODate;
  onPick: (date: ISODate) => void;
  onClosed: () => void;
}

/** One day or month in the grid. */
function Cell({
  label,
  spoken,
  selected,
  outlined,
  disabled,
  onPress,
}: {
  label: string;
  spoken: string;
  selected: boolean;
  outlined?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={spoken}
      accessibilityState={{ selected, disabled }}
      style={[
        styles.cell,
        { borderColor: outlined ? c.primary : 'transparent' },
        selected ? { backgroundColor: c.chipOnBg, borderColor: c.chipOnBg } : null,
      ]}
    >
      <Text
        variant="small"
        weight="medium"
        tabular
        maxScale={1.3}
        color={selected ? 'chipOnText' : disabled ? 'faint' : 'ink'}
      >
        {label}
      </Text>
    </Touchable>
  );
}

function Body({ value, onPick }: Omit<DateSheetProps, 'onClosed'>) {
  const { today } = useToday();
  const { close } = useSheet();
  const [month, setMonth] = useState<MonthKey>(monthOf(value));
  const [pickingMonth, setPickingMonth] = useState(false);
  const yesterday = addDays(today, -1);
  const current = monthOf(today);
  const step = pickingMonth ? 12 : 1;
  const year = month.slice(0, 4);
  const atEnd = pickingMonth ? year >= today.slice(0, 4) : month >= current;

  const pick = (date: ISODate) => {
    onPick(date);
    close();
  };

  return (
    <>
      <ChipGroup
        options={[
          { value: today, label: 'Today' },
          { value: yesterday, label: 'Yesterday' },
        ]}
        selected={[value]}
        onChange={([d]) => d && pick(d)}
      />
      <View style={styles.head}>
        <IconButton
          variant="bare"
          icon="chevL"
          accessibilityLabel={pickingMonth ? 'Previous year' : 'Previous month'}
          onPress={() => setMonth(shiftMonth(month, -step))}
        />
        <Touchable
          onPress={() => setPickingMonth(!pickingMonth)}
          accessibilityLabel={pickingMonth ? `${year}, back to days` : `${monthYear(month)}, choose a month`}
          style={styles.title}
        >
          <Text variant="section">{pickingMonth ? year : monthYear(month)}</Text>
          <Icon name="chevD" size={iconSize.md} color="muted" strokeWidth={2} />
        </Touchable>
        {/* Nothing after today to go to; the space stays so the title doesn't move */}
        {atEnd ? (
          <View style={styles.arrow} />
        ) : (
          <IconButton
            variant="bare"
            icon="chevR"
            accessibilityLabel={pickingMonth ? 'Next year' : 'Next month'}
            onPress={() => {
              const next = shiftMonth(month, step);
              setMonth(next > current ? current : next);
            }}
          />
        )}
      </View>
      {pickingMonth ? (
        <View style={styles.months}>
          {Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map((m) => (
            <View key={m} style={styles.month}>
              <Cell
                label={monthName(m)}
                spoken={monthYear(m)}
                selected={m === month}
                disabled={m > current}
                onPress={() => {
                  setMonth(m);
                  setPickingMonth(false);
                }}
              />
            </View>
          ))}
        </View>
      ) : (
        <View>
          <View
            style={styles.week}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {WEEK.map((d, i) => (
              <Text key={i} variant="caption" color="muted" align="center" maxScale={1.3} style={styles.day}>
                {d}
              </Text>
            ))}
          </View>
          {monthRows(month).map((week, i) => (
            <View key={i} style={styles.week}>
              {week.map((date, j) => (
                <View key={j} style={styles.day}>
                  {date ? (
                    <Cell
                      label={String(Number(date.slice(8)))}
                      spoken={date === today ? `Today, ${fullDate(date)}` : fullDate(date)}
                      selected={date === value}
                      outlined={date === today}
                      disabled={date > today}
                      onPress={() => pick(date)}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          ))}
        </View>
      )}
    </>
  );
}

export function DateSheet({ onClosed, ...body }: DateSheetProps) {
  return (
    <Sheet title="Date" label="Choose a date" onClosed={onClosed} scroll>
      <Body {...body} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flexDirection: 'row', alignItems: 'center', gap: space[6], minHeight: size.touch },
  arrow: { width: size.iconButton },
  week: { flexDirection: 'row' },
  day: { flex: 1 },
  months: { flexDirection: 'row', flexWrap: 'wrap' },
  month: { width: '33.33%', padding: space[4] },
  cell: {
    height: size.touch,
    borderRadius: radius.chip,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
