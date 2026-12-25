import { useMemo } from 'react';

import { useGroupExpenses, useGroups, usePeople, useSettlements } from '@/data/queries';
import type { AvatarTone, ID, Person } from '@/types/domain';
import { groupPosition, overallPosition } from '@/utils/splits';

export const ME = 'me';

/** People, groups, expenses and settlements with the derived positions (spec §6 invariants). */
export function useSplits() {
  const people = usePeople();
  const groups = useGroups();
  const expenses = useGroupExpenses();
  const settlements = useSettlements();
  const all = [people, groups, expenses, settlements];
  const loading = all.some((q) => q.isPending);
  /** Nothing to show, not even from last time. */
  const failed = all.some((q) => q.isLoadingError);
  const refetch = () => void Promise.all(all.map((q) => q.refetch()));

  const data = useMemo(() => {
    const ps = people.data ?? [];
    const person = (id: ID): Person =>
      ps.find((p) => p.id === id) ?? {
        id,
        name: 'Former member',
        initials: 'FM',
        avatarTone: 'green' as AvatarTone,
      };
    const ex = expenses.data ?? [];
    const paid = settlements.data ?? [];
    return {
      people: ps,
      person,
      groups: groups.data ?? [],
      expenses: ex,
      settlements: paid,
      overall: overallPosition(ex, paid, ME),
      groupPos: (groupId: ID) => groupPosition(ex, groupId, ME, paid),
    };
  }, [people.data, groups.data, expenses.data, settlements.data]);
  return { ...data, loading, failed, refetch };
}
