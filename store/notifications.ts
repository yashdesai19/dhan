import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { ID } from '@/types/domain';

/** Enough for everything that can be listed at once; what is no longer listed drops off the end. */
const KEEP = 300;

interface ReadStore {
  /** The notifications already opened or marked read, newest first. */
  read: ID[];
  markRead: (ids: readonly ID[]) => void;
  reset: () => void;
}

export const useReadStore = create<ReadStore>()(
  persist(
    (set) => ({
      read: [],
      markRead: (ids) => set((s) => ({ read: [...new Set([...ids, ...s.read])].slice(0, KEEP) })),
      reset: () => set({ read: [] }),
    }),
    {
      name: 'dhan.notifications',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ read: s.read }),
    },
  ),
);
