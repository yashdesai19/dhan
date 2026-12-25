import { Share } from 'react-native';

import { inrExact } from '@/utils/format';

/** Opens the phone's share sheet with a friendly payment reminder (WhatsApp, SMS, email...). */
export function remind(name: string, amount: number, groupName?: string): void {
  const first = name.split(' ')[0] || name;
  const where = groupName ? ` for ${groupName}` : '';
  void Share.share({
    message: `Hi ${first}, a quick reminder: you owe me ${inrExact(amount)}${where}. Thanks!`,
  }).catch(() => undefined);
}
