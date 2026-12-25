import { Button, EmptyState } from '@/components';

/** In place of something that couldn't be loaded, so it doesn't look as if there were nothing in it. */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon="wifioff"
      title={`Couldn’t load ${what}`}
      body="Nothing is lost. Check your connection and try again."
    >
      <Button label="Try again" kind="secondary" icon="repeat" size="sm" onPress={onRetry} />
    </EmptyState>
  );
}
