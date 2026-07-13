export interface Account {
  id: string;
  name: string;
  /** ISO-4217 currency code, e.g. "USD". */
  currency: string;
  /** Balance in minor units (integer cents). */
  balance: number;
  /** Optimistic-locking version; incremented on every balance change. */
  version: number;
  createdAt: number;
  updatedAt: number;
}

export type TransferStatus = 'completed';

export interface Transfer {
  id: string;
  idempotencyKey: string | null;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  currency: string;
  status: TransferStatus;
  createdAt: number;
}

export interface LedgerEntry {
  id: string;
  accountId: string;
  /** The transfer that produced this entry, or null for an opening deposit. */
  transferId: string | null;
  /** Signed minor units: positive = credit, negative = debit. */
  amount: number;
  /** Account balance immediately after this entry (audit trail). */
  balanceAfter: number;
  createdAt: number;
}
