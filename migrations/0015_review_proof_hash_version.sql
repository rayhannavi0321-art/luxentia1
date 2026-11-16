-- Local Phase 4 hardening: distinguish keyed proof HMACs from legacy unkeyed SHA-256 values.
-- Existing rows remain version 0 and are not eligible for invite redemption or public verification.
ALTER TABLE review_invites ADD COLUMN proof_hash_version INTEGER NOT NULL DEFAULT 0
  CHECK (proof_hash_version IN (0, 1));
