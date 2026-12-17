-- The Node worker and its pg-boss job queue are gone (the Go program polls tables instead).
-- The queue only held transient job rows, no user data.
DROP SCHEMA IF EXISTS "pgboss" CASCADE;
