import { WalletStore } from './db/store';

export interface Counters {
  accountsCreated: number;
  transfersCompleted: number;
  transfersDeduped: number;
  transfersRejected: number;
}

export function createCounters(): Counters {
  return { accountsCreated: 0, transfersCompleted: 0, transfersDeduped: 0, transfersRejected: 0 };
}

/**
 * Prometheus exposition. Alongside the counters, `wallet_total_balance` is an invariant
 * gauge: with only internal transfers it must never change, which is a cheap way to catch a
 * bug that creates or destroys money.
 */
export function renderPrometheus(counters: Counters, store: WalletStore): string {
  const lines: string[] = [];

  const counter = (name: string, help: string, value: number): void => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} counter`, `${name} ${value}`);
  };
  const gauge = (name: string, help: string, value: number): void => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name} ${value}`);
  };

  counter('wallet_accounts_created_total', 'Accounts created.', counters.accountsCreated);
  counter('wallet_transfers_completed_total', 'Transfers that moved funds.', counters.transfersCompleted);
  counter('wallet_transfers_deduped_total', 'Idempotent transfer replays.', counters.transfersDeduped);
  counter('wallet_transfers_rejected_total', 'Transfers rejected for insufficient funds.', counters.transfersRejected);
  gauge('wallet_accounts', 'Current number of accounts.', store.accountCount());
  gauge('wallet_total_balance', 'Sum of all account balances (minor units); invariant under transfers.', store.totalBalance());

  return lines.join('\n') + '\n';
}
