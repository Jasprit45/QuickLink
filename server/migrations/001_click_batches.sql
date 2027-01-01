CREATE TABLE IF NOT EXISTS processed_click_batches (
    batch_id UUID PRIMARY KEY,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Retain IDs while any queued or manually replayed batch can exist.
-- Deleted URLs intentionally receive no further click updates.
