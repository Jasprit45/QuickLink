-- Supports 20-character custom aliases plus a hyphen and 4-character suffix.
ALTER TABLE urls ALTER COLUMN short_code TYPE VARCHAR(255);
