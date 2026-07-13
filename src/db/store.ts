import Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { Account, LedgerEntry, Transfer } from '../domain/types';
import {
  ConcurrencyError,
  CurrencyMismatchError,
  IdempotencyConflictError,
  InsufficientFundsError,
  NotFoundError,
  ValidationError,
} from '../domain/errors';

export interface CreateAccountInput {
  name: string;
  currency: string;
  /** Opening balance in minor units; recorded as an opening ledger entry. */
  initialBalance?: number;
}

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  idempotencyKey?: string | null;
}

export interface TransferResult {
  transfer: Transfer;
  /** True when an idempotent replay returned the original transfer (no funds moved). */
  deduped: boolean;
}

/**
 * Persistence boundary. Coding the service to this interface (not to SQLite) keeps the
 * business logic storage-agnostic; a Postgres implementation (`SELECT … FOR UPDATE`) could
 * replace this without touching the service.
 */
export interface WalletStore {
  createAccount(input: CreateAccountInput, now?: number): Account;
  getAccount(id: string): Account | undefined;
  getLedger(accountId: string, limit?: number): LedgerEntry[];
  transfer(input: TransferInput, now?: number): TransferResult;
  getTransfer(id: string): Transfer | undefined;
  totalBalance(): number;
  accountCount(): number;
  close(): void;
}

interface AccountRow {
  id: string;
  name: string;
  currency: string;
  balance: number;
  version: number;
  created_at: number;
  updated_at: number;
}

interface TransferRow {
  id: string;
  idempotency_key: string | null;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  currency: string;
  status: 'completed';
  created_at: number;
}

interface LedgerRow {
  id: string;
  account_id: string;
  transfer_id: string | null;
  amount: number;
  balance_after: number;
  created_at: number;
}

const mapAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  currency: r.currency,
  balance: r.balance,
  version: r.version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapTransfer = (r: TransferRow): Transfer => ({
  id: r.id,
  idempotencyKey: r.idempotency_key,
  fromAccountId: r.from_account_id,
  toAccountId: r.to_account_id,
  amount: r.amount,
  currency: r.currency,
  status: r.status,
  createdAt: r.created_at,
});

const mapLedger = (r: LedgerRow): LedgerEntry => ({
  id: r.id,
  accountId: r.account_id,
  transferId: r.transfer_id,
  amount: r.amount,
  balanceAfter: r.balance_after,
  createdAt: r.created_at,
});

export class SqliteWalletStore implements WalletStore {
  private readonly db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        currency   TEXT NOT NULL,
        balance    INTEGER NOT NULL,
        version    INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS transfers (
        id              TEXT PRIMARY KEY,
        idempotency_key TEXT,
        from_account_id TEXT NOT NULL REFERENCES accounts(id),
        to_account_id   TEXT NOT NULL REFERENCES accounts(id),
        amount          INTEGER NOT NULL,
        currency        TEXT NOT NULL,
        status          TEXT NOT NULL,
        created_at      INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_transfers_idempotency
        ON transfers (idempotency_key) WHERE idempotency_key IS NOT NULL;
      CREATE TABLE IF NOT EXISTS ledger_entries (
        id            TEXT PRIMARY KEY,
        account_id    TEXT NOT NULL REFERENCES accounts(id),
        transfer_id   TEXT REFERENCES transfers(id),
        amount        INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        created_at    INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger_entries (account_id, created_at);
    `);
  }

  createAccount(input: CreateAccountInput, now: number = Date.now()): Account {
    const opening = input.initialBalance ?? 0;
    if (!Number.isInteger(opening) || opening < 0) {
      throw new ValidationError('initialBalance must be a non-negative integer in minor units');
    }
    const row: AccountRow = {
      id: nanoid(),
      name: input.name,
      currency: input.currency,
      balance: opening,
      version: 0,
      created_at: now,
      updated_at: now,
    };
    const create = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO accounts (id, name, currency, balance, version, created_at, updated_at)
           VALUES (@id, @name, @currency, @balance, @version, @created_at, @updated_at)`,
        )
        .run(row);
      if (opening > 0) this.insertLedger(row.id, null, opening, opening, now);
    });
    create();
    return mapAccount(row);
  }

  getAccount(id: string): Account | undefined {
    const row = this.getAccountRow(id);
    return row ? mapAccount(row) : undefined;
  }

  private getAccountRow(id: string): AccountRow | undefined {
    return this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as AccountRow | undefined;
  }

  getLedger(accountId: string, limit = 100): LedgerEntry[] {
    const rows = this.db
      .prepare(
        // rowid tiebreaker = insertion order, so entries in the same millisecond stay deterministic.
        'SELECT * FROM ledger_entries WHERE account_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?',
      )
      .all(accountId, limit) as LedgerRow[];
    return rows.map(mapLedger);
  }

  getTransfer(id: string): Transfer | undefined {
    const row = this.db.prepare('SELECT * FROM transfers WHERE id = ?').get(id) as
      | TransferRow
      | undefined;
    return row ? mapTransfer(row) : undefined;
  }

  /**
   * Move funds atomically. The whole method body runs inside a single SQLite transaction:
   * the idempotency check, both balance updates, and both ledger writes either all commit
   * or all roll back. Balance updates are version-guarded so a concurrent modification is
   * detected instead of silently overwriting (lost update).
   */
  transfer(input: TransferInput, now: number = Date.now()): TransferResult {
    const { fromAccountId, toAccountId, amount, idempotencyKey } = input;

    const run = this.db.transaction((): TransferResult => {
      if (idempotencyKey) {
        const existing = this.findTransferByKey(idempotencyKey);
        if (existing) {
          if (
            existing.from_account_id !== fromAccountId ||
            existing.to_account_id !== toAccountId ||
            existing.amount !== amount
          ) {
            throw new IdempotencyConflictError();
          }
          return { transfer: mapTransfer(existing), deduped: true };
        }
      }

      const from = this.getAccountRow(fromAccountId);
      if (!from) throw new NotFoundError(`account ${fromAccountId} not found`);
      const to = this.getAccountRow(toAccountId);
      if (!to) throw new NotFoundError(`account ${toAccountId} not found`);
      if (from.currency !== to.currency) throw new CurrencyMismatchError();
      if (from.balance < amount) throw new InsufficientFundsError();

      // Version-guarded debit then credit: each UPDATE must affect exactly one row, else
      // the account changed under us (optimistic-locking failure).
      const debit = this.db
        .prepare(
          `UPDATE accounts SET balance = balance - @amount, version = version + 1, updated_at = @now
             WHERE id = @id AND version = @version`,
        )
        .run({ amount, now, id: from.id, version: from.version });
      if (debit.changes !== 1) throw new ConcurrencyError();

      const credit = this.db
        .prepare(
          `UPDATE accounts SET balance = balance + @amount, version = version + 1, updated_at = @now
             WHERE id = @id AND version = @version`,
        )
        .run({ amount, now, id: to.id, version: to.version });
      if (credit.changes !== 1) throw new ConcurrencyError();

      const transferRow: TransferRow = {
        id: nanoid(),
        idempotency_key: idempotencyKey ?? null,
        from_account_id: from.id,
        to_account_id: to.id,
        amount,
        currency: from.currency,
        status: 'completed',
        created_at: now,
      };
      this.db
        .prepare(
          `INSERT INTO transfers (id, idempotency_key, from_account_id, to_account_id, amount,
              currency, status, created_at)
           VALUES (@id, @idempotency_key, @from_account_id, @to_account_id, @amount,
              @currency, @status, @created_at)`,
        )
        .run(transferRow);

      // Double-entry: one debit row on the sender, one credit row on the receiver.
      this.insertLedger(from.id, transferRow.id, -amount, from.balance - amount, now);
      this.insertLedger(to.id, transferRow.id, amount, to.balance + amount, now);

      return { transfer: mapTransfer(transferRow), deduped: false };
    });

    return run();
  }

  private findTransferByKey(key: string): TransferRow | undefined {
    return this.db.prepare('SELECT * FROM transfers WHERE idempotency_key = ?').get(key) as
      | TransferRow
      | undefined;
  }

  private insertLedger(
    accountId: string,
    transferId: string | null,
    amount: number,
    balanceAfter: number,
    now: number,
  ): void {
    this.db
      .prepare(
        `INSERT INTO ledger_entries (id, account_id, transfer_id, amount, balance_after, created_at)
         VALUES (@id, @account_id, @transfer_id, @amount, @balance_after, @created_at)`,
      )
      .run({
        id: nanoid(),
        account_id: accountId,
        transfer_id: transferId,
        amount,
        balance_after: balanceAfter,
        created_at: now,
      });
  }

  totalBalance(): number {
    const r = this.db.prepare('SELECT COALESCE(SUM(balance), 0) AS total FROM accounts').get() as {
      total: number;
    };
    return r.total;
  }

  accountCount(): number {
    const r = this.db.prepare('SELECT COUNT(*) AS c FROM accounts').get() as { c: number };
    return r.c;
  }

  close(): void {
    this.db.close();
  }
}
