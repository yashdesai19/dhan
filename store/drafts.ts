import { create } from 'zustand';

import type { ID, SplitMethod } from '@/types/domain';
import type { DraftIds } from '@/utils/entry';
import type { SplitItem } from '@/utils/splits';

export { amountValue, pressKey } from '@/utils/keypad';

/** In-progress Add expense / Add income / Transfer values; restored by Undo (spec §12). */
export interface EntryDraft extends DraftIds {
  amount: string;
  date?: string;
  note: string;
  /** For income: the client who paid it. */
  clientId?: ID;
  /** Also record it every month from now on. */
  repeat?: boolean;
}

export const initialEntry: EntryDraft = {
  amount: '0',
  categoryId: 'food',
  incomeSourceId: 'salary',
  accountId: 'hdfc',
  fromId: 'hdfc',
  toId: 'cash',
  note: '',
};

interface EntryDraftStore {
  draft: EntryDraft;
  patch: (p: Partial<EntryDraft>) => void;
  reset: () => void;
  restore: (d: EntryDraft) => void;
}

export const useEntryDraftStore = create<EntryDraftStore>((set) => ({
  draft: initialEntry,
  patch: (p) => set((s) => ({ draft: { ...s.draft, ...p } })),
  reset: () => set({ draft: initialEntry }),
  restore: (d) => set({ draft: d }),
}));

export interface SplitDraft {
  amount: string;
  title: string;
  paidBy: ID;
  /** Account you paid from, when you paid; empty means your first account. */
  accountId: ID;
  /** Your expense this is the group side of ("Split this"): it takes that entry's place. */
  replacesId?: ID;
  /** Empty means your newest group. */
  groupId: ID;
  method: SplitMethod;
  /** Members left out of the maps below have a share like everyone else's. */
  included: Record<ID, boolean>;
  exact: Record<ID, string>;
  percent: Record<ID, string>;
  shares: Record<ID, number>;
  items: SplitItem[];
}

export const initialSplit: SplitDraft = {
  amount: '',
  title: '',
  paidBy: 'me',
  accountId: '',
  groupId: '',
  method: 'equal',
  included: {},
  exact: {},
  percent: {},
  shares: {},
  items: [],
};

interface SplitDraftStore {
  draft: SplitDraft;
  patch: (p: Partial<SplitDraft>) => void;
  reset: (p?: Partial<SplitDraft>) => void;
  restore: (d: SplitDraft) => void;
}

export const useSplitDraftStore = create<SplitDraftStore>((set) => ({
  draft: initialSplit,
  patch: (p) => set((s) => ({ draft: { ...s.draft, ...p } })),
  reset: (p) => set({ draft: { ...initialSplit, ...p } }),
  restore: (d) => set({ draft: d }),
}));
