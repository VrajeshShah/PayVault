-- Expand-only forward migration: ledger integrity triggers and duplicate-allocation guard.
-- Enforces atomic invariants inside D1 db.batch() transactions regardless of concurrent requests.

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_allocations_tx_ob
    ON payment_allocations(transaction_id, obligation_id);

CREATE TRIGGER IF NOT EXISTS trg_payment_allocations_guard
BEFORE INSERT ON payment_allocations
BEGIN
    SELECT RAISE(ABORT, 'CONFLICT_OBLIGATION_NOT_OPEN')
    WHERE NOT EXISTS (
        SELECT 1 FROM payment_obligations o
        WHERE o.id = NEW.obligation_id
          AND o.status IN ('pending', 'partial')
    );

    SELECT RAISE(ABORT, 'CONFLICT_CLIENT_MISMATCH')
    WHERE NOT EXISTS (
        SELECT 1
        FROM payment_obligations o
        JOIN transactions t ON t.id = NEW.transaction_id
        WHERE o.id = NEW.obligation_id
          AND t.client_id = o.client_id
    );

    SELECT RAISE(ABORT, 'CONFLICT_OVER_ALLOCATION')
    WHERE (
        COALESCE((
            SELECT SUM(pa.amount_paise)
            FROM payment_allocations pa
            JOIN transactions t ON t.id = pa.transaction_id
            WHERE pa.obligation_id = NEW.obligation_id
              AND t.status = 'recorded'
        ), 0) + NEW.amount_paise
    ) > (
        SELECT o.amount_paise
        FROM payment_obligations o
        WHERE o.id = NEW.obligation_id
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_transactions_no_revoid
BEFORE UPDATE ON transactions
WHEN OLD.status = 'voided'
BEGIN
    SELECT RAISE(ABORT, 'CONFLICT_ALREADY_VOIDED');
END;

CREATE TRIGGER IF NOT EXISTS trg_extensions_guard
BEFORE INSERT ON extensions
BEGIN
    SELECT RAISE(ABORT, 'CONFLICT_EXTENSION_NOT_ALLOWED')
    WHERE NOT EXISTS (
        SELECT 1 FROM payment_obligations o
        WHERE o.id = NEW.obligation_id
          AND o.status IN ('pending', 'partial')
          AND o.due_date = NEW.previous_due_date
    );
END;
