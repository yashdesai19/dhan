import { useEntryDraftStore, useSplitDraftStore } from './drafts';
import { useFiltersStore } from './filters';
import { useReadStore } from './notifications';
import { defaultPrefs, usePrefsStore } from './prefs';
import { useAssistantStore, useHighlightStore, useToastStore } from './ui';

/**
 * Forgets what the app remembers about the person who was signed in, so the next one doesn't find
 * their filters, half-typed entries or an Undo. How the app looks and locks stays: that's the phone's.
 */
export function forgetUser(): void {
  useEntryDraftStore.getState().reset();
  useSplitDraftStore.getState().reset();
  useFiltersStore.getState().reset();
  useReadStore.getState().reset();
  useAssistantStore.getState().reset();
  useHighlightStore.getState().set(null);
  useToastStore.getState().hide();
  usePrefsStore.getState().set('activeBookId', defaultPrefs.activeBookId);
}
