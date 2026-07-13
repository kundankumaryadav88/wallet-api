/**
 * Typed application errors. Each carries the HTTP status and a stable machine-readable
 * `code`, so the central error handler can map any thrown error to a response without
 * route handlers needing try/catch.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'invalid request') {
    super(400, 'validation_error', message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'not found') {
    super(404, 'not_found', message);
  }
}

export class InsufficientFundsError extends AppError {
  constructor(message = 'insufficient funds') {
    super(422, 'insufficient_funds', message);
  }
}

export class CurrencyMismatchError extends AppError {
  constructor(message = 'accounts have different currencies') {
    super(422, 'currency_mismatch', message);
  }
}

export class IdempotencyConflictError extends AppError {
  constructor(message = 'idempotency key was reused with different parameters') {
    super(409, 'idempotency_conflict', message);
  }
}

export class ConcurrencyError extends AppError {
  constructor(message = 'account changed concurrently, please retry') {
    super(409, 'concurrency_conflict', message);
  }
}
