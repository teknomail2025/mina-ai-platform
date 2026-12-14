-- Add an expiring lease so concurrent task runners cannot execute the same step.
ALTER TABLE mina_tasks ADD COLUMN lease_token TEXT;
ALTER TABLE mina_tasks ADD COLUMN lease_until INTEGER;
