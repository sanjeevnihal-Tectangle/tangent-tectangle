-- Tangent: Sales executive role.
-- Kept in its own migration: a new enum value cannot be used in the same
-- transaction that adds it, and 20261216000200_sales_leads.sql grants it permissions.
-- Idempotent — safe to re-run.

alter type public.member_role add value if not exists 'sales';
