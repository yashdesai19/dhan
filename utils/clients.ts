// What each client still owes: what they were billed less what they have paid.
import type { Client, ClientBill, ISODate, Rupees } from '@/types/domain';
import { dayMonth, fullDate } from './dates';
import { inrExact } from './format';
import { toPaise } from './splits';

export interface ClientStatus {
  billed: Rupees;
  received: Rupees;
  /** Still to come. Below zero they have paid ahead. */
  pending: Rupees;
  /** Oldest first, with what is left to pay of each. A payment settles the oldest bills first. */
  bills: { bill: ClientBill; left: Rupees }[];
  /** The date of the oldest bill that isn't paid in full. */
  since?: ISODate;
}

export function clientStatus(c: Client): ClientStatus {
  let paid = c.received;
  const bills = [...c.bills]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((bill) => {
      const used = Math.min(paid, bill.amount);
      paid = toPaise(paid - used);
      return { bill, left: toPaise(bill.amount - used) };
    });
  const billed = toPaise(c.bills.reduce((s, b) => s + b.amount, 0));
  return {
    billed,
    received: c.received,
    pending: toPaise(billed - c.received),
    bills,
    since: bills.find((b) => b.left > 0)?.bill.date,
  };
}

/** Each client with its status: the ones who owe the most first, then the rest by name. */
export function clientRows(clients: readonly Client[]): { client: Client; status: ClientStatus }[] {
  const owes = (s: ClientStatus) => Math.max(0, s.pending);
  return clients
    .map((client) => ({ client, status: clientStatus(client) }))
    .sort((a, b) => owes(b.status) - owes(a.status) || a.client.name.localeCompare(b.client.name));
}

/** All that clients still owe. One who has paid ahead doesn't make the others owe less. */
export function owedByClients(clients: readonly Client[]): Rupees {
  return toPaise(clients.reduce((s, c) => s + Math.max(0, clientStatus(c).pending), 0));
}

/** "Since 5 Sep", "All paid"... */
export function statusLine({ billed, pending, since }: ClientStatus, today: ISODate): string {
  if (since) return `Since ${since.slice(0, 4) === today.slice(0, 4) ? dayMonth(since) : fullDate(since)}`;
  if (pending < 0) return 'Paid ahead';
  return billed > 0 ? 'All paid' : 'No bills yet';
}

/** A message asking for what is pending, bill by bill, for the user to send. */
export function reminderText(c: Client): string {
  const { pending, bills } = clientStatus(c);
  const open = bills.filter((b) => b.left > 0);
  return [
    `Hi ${c.name}, a quick reminder that ${inrExact(pending)} is pending:`,
    ...open.map(({ bill, left }) => `• ${bill.title}, ${fullDate(bill.date)}: ${inrExact(left)}`),
    'Thank you!',
  ].join('\n');
}
