-- ============================================================================
-- TAMILNADU SUPPLIERS - OWN KEYBOARD SHORTCUTS
-- Migration: 20261221_user_shortcuts.sql
--
--   users.shortcuts: the keyboard shortcuts each person set in Settings ->
--   Shortcuts, as a list like [{"key":"q","href":"/quotations/create"}].
--   Empty (NULL) means the person never changed them, so the app uses the
--   standard ones (Ctrl+Q New quotation, Ctrl+B New bill entry).
--   Before this runs the app still works: everyone gets the standard ones and
--   saving their own shows a message.
--
-- Works on both backends; safe to re-run.
-- ============================================================================

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS shortcuts jsonb;
