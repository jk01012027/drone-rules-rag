-- Ingestion is a rare, deliberate event, so keep the door shut by default.
-- (Supabase security advisor flags SECURITY DEFINER functions callable by anon.)
--
-- To re-ingest:   grant execute on function public.ingest_chunks(text, jsonb, boolean) to anon;
--                 npm run upload
--                 revoke execute on function public.ingest_chunks(text, jsonb, boolean) from anon;
revoke execute on function public.ingest_chunks(text, jsonb, boolean) from anon;
