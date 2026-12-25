// Add, edit or remove a category. Every book has its own list, so a new one goes in one book.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import {
  Button,
  Icon,
  SectionLabel,
  Sheet,
  Text,
  TextField,
  Touchable,
  useSheet,
  type IconName,
} from '@/components';
import { useCreateCategory, useSetCategoryRemoved, useUpdateCategory } from '@/data/queries';
import { undo } from '@/data/queries/actions';
import { useToastStore } from '@/store/ui';
import { iconSize, radius, size, space, useColors } from '@/theme';
import type { Category, CategoryKind, ID } from '@/types/domain';
import { CATEGORY_ICONS } from '@/utils/categories';
import { runUndo } from './undo';

interface CategorySheetProps {
  /** The one to edit. Without it, a new one is added to the book. */
  category?: Category;
  bookId: ID;
  kind: CategoryKind;
  onSaved?: (category: Category) => void;
  onClosed: () => void;
}

function IconGrid({ value, onChange }: { value: IconName; onChange: (icon: IconName) => void }) {
  const c = useColors();
  return (
    <View style={styles.icons} accessibilityRole="radiogroup" accessibilityLabel="Icon">
      {CATEGORY_ICONS.map(({ icon, label }) => {
        const on = icon === value;
        return (
          <View key={icon} style={styles.iconSlot}>
            <Touchable
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ selected: on }}
              onPress={() => onChange(icon)}
              style={[
                styles.icon,
                {
                  backgroundColor: on ? c.primarySoft : c.surface,
                  borderColor: on ? c.primary : c.line,
                  borderWidth: on ? 2 : 1,
                },
              ]}
            >
              <Icon name={icon} size={iconSize.xl} color={on ? 'primary' : 'ink'} />
            </Touchable>
          </View>
        );
      })}
    </View>
  );
}

function Body({ category, bookId, kind, onSaved }: Omit<CategorySheetProps, 'onClosed'>) {
  const { close } = useSheet();
  const qc = useQueryClient();
  const create = useCreateCategory();
  const update = useUpdateCategory();
  const setRemoved = useSetCategoryRemoved();
  const show = useToastStore((s) => s.show);
  const [name, setName] = useState(category?.name ?? '');
  const [icon, setIcon] = useState<IconName>(category?.icon ?? (kind === 'income' ? 'income' : 'tag'));
  const [error, setError] = useState<string | null>(null);

  const done = {
    onSuccess: (c: Category) => {
      onSaved?.(c);
      close();
    },
    onError: (e: Error) => setError(e.message),
  };
  const save = () => {
    setError(null);
    if (category) update.mutate({ id: category.id, patch: { name, icon } }, done);
    else create.mutate({ name, icon, kind, bookId }, done);
  };
  const remove = (c: Category) =>
    setRemoved.mutate(
      { id: c.id, removed: true },
      {
        onSuccess: () =>
          close(() =>
            show({
              message: `${c.name} removed`,
              actionLabel: 'Undo',
              placement: 'bottom',
              onAction: () => runUndo(() => undo.removedCategory(qc, c.id)),
            }),
          ),
        onError: (e) => setError(e.message),
      },
    );

  return (
    <>
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder={kind === 'income' ? 'Rent received' : 'Packing material'}
        maxLength={60}
        error={error}
      />
      <View style={styles.group}>
        <SectionLabel>Icon</SectionLabel>
        <IconGrid value={icon} onChange={setIcon} />
      </View>
      <Button
        label={category ? 'Save category' : 'Add category'}
        disabled={!name.trim()}
        loading={create.isPending || update.isPending}
        onPress={save}
      />
      {category ? (
        <View style={styles.remove}>
          <Button
            label="Remove category"
            kind="ghost"
            size="sm"
            loading={setRemoved.isPending}
            onPress={() => remove(category)}
          />
          <Text variant="meta" color="muted" align="center">
            Entries you already saved keep it. You can bring it back later.
          </Text>
        </View>
      ) : null}
    </>
  );
}

export function CategorySheet({ onClosed, ...body }: CategorySheetProps) {
  const what = body.kind === 'income' ? 'income category' : 'expense category';
  const title = body.category ? `Edit ${what}` : `New ${what}`;
  return (
    <Sheet title={title} label={title} onClosed={onClosed} scroll>
      <Body {...body} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[10] },
  icons: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space[4] },
  iconSlot: { width: `${100 / 7}%`, padding: space[4] },
  icon: { height: size.touch, borderRadius: radius.chip, alignItems: 'center', justifyContent: 'center' },
  remove: { gap: space[4] },
});
