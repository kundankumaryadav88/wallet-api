import { WalletStore, CreateAccountInput, TransferResult } from '../db/store';
import { Account, LedgerEntry, Transfer } from '../domain/types';
import { assertValidAmount } from '../domain/money';
import { InsufficientFundsError, NotFoundError, ValidationError } from '../domain/errors';
import { Counters } from '../metrics';

export interface TransferRequest {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
}

/** Business logic: input rules + idempotency orchestration + metrics. */
export class WalletService {
  constructor(
    private readonly store: WalletStore,
    private readonly counters: Counters,
  ) {}

  createAccount(input: CreateAccountInput): Account {
    const account = this.store.createAccount(input);
    this.counters.accountsCreated += 1;
    return account;
  }

  getAccount(id: string): Account {
    const account = this.store.getAccount(id);
    if (!account) throw new NotFoundError(`account ${id} not found`);
    return account;
  }

  getLedger(accountId: string): LedgerEntry[] {
    this.getAccount(accountId); // 404 if the account doesn't exist
    return this.store.getLedger(accountId);
  }

  getTransfer(id: string): Transfer {
    const transfer = this.store.getTransfer(id);
    if (!transfer) throw new NotFoundError(`transfer ${id} not found`);
    return transfer;
  }

  transfer(req: TransferRequest, idempotencyKey: string | null): TransferResult {
    assertValidAmount(req.amount);
    if (req.fromAccountId === req.toAccountId) {
      throw new ValidationError('cannot transfer to the same account');
    }
    try {
      const result = this.store.transfer({ ...req, idempotencyKey });
      if (result.deduped) this.counters.transfersDeduped += 1;
      else this.counters.transfersCompleted += 1;
      return result;
    } catch (err) {
      if (err instanceof InsufficientFundsError) this.counters.transfersRejected += 1;
      throw err;
    }
  }
}
