-- pg_trgm: trigram index for the "contains" search on places (docs/schema-db.md).
-- Trusted extension since PostgreSQL 13: the database owner can create it without superuser.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
