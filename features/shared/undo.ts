import { useToastStore } from '@/store/ui';

/**
 * Runs a toast's Undo. When it fails the user is told and can try again, instead of being left to
 * think it was done.
 */
export function runUndo(work: () => Promise<unknown>): void {
  work().catch((e: unknown) => {
    const why = e instanceof Error && e.message ? ` ${e.message}` : '';
    useToastStore.getState().show({
      message: `Couldn’t undo that.${why}`,
      tone: 'error',
      actionLabel: 'Try again',
      onAction: () => runUndo(work),
    });
  });
}
