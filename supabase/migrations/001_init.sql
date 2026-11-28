-- Drone Rules RAG — database schema.
-- Postgres does triple duty here: vector store (pgvector), keyword index (tsvector),
-- and app database (logs, rate limits). One system to run = fewer moving parts.

create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- chunks
create table if not exists public.chunks (
  id           text primary key,
  source_id    text not null,
  source_title text not null,
  authority    text not null check (authority in ('regulation', 'statute', 'guidance')),
  ref          text not null,          -- "14 CFR § 107.29"
  heading      text not null,
  url          text not null,          -- deep link used in citations
  page         int,
  header       text not null,          -- contextual chunk header (hierarchy path)
  body         text not null,          -- original text shown to users
  context      text,                   -- optional LLM-written context (contextual retrieval)
  embedding    extensions.vector(384) not null,   -- gte-small, L2-normalised
  -- Keyword index over the same text we embed. 'english' = Snowball stemming + stopwords.
  fts tsvector generated always as (
    to_tsvector('english', header || ' ' || coalesce(context, '') || ' ' || body)
  ) stored
);

create index if not exists chunks_fts_idx on public.chunks using gin (fts);
-- HNSW = approximate nearest neighbour index. With 359 rows a sequential scan is
-- actually fine; the index is here because it's what you need at 100k+ rows.
-- vector_ip_ops (inner product) because embeddings are normalised: <#> = -cosine.
create index if not exists chunks_embedding_idx on public.chunks using hnsw (embedding extensions.vector_ip_ops);

-- RLS on, no policies: the public cannot read/write tables directly. Only the
-- Edge Function (service role) and the SECURITY DEFINER ingest function touch data.
alter table public.chunks enable row level security;

-- ---------------------------------------------------------------- hybrid search
-- Weighted Reciprocal Rank Fusion of keyword + vector rankings, in one SQL round-trip.
-- Mirrors src/search.ts so offline eval numbers transfer to production.
create or replace function public.hybrid_search(
  query_text      text,
  query_embedding extensions.vector(384),
  match_count     int   default 30,
  bm25_weight     float default 0.5,
  dense_weight    float default 1.0,
  rrf_k           int   default 60,
  candidates      int   default 40
)
returns table (
  id text, source_id text, source_title text, authority text, ref text, heading text,
  url text, page int, header text, body text,
  score float, kw_rank int, dense_rank int
)
language sql stable
set search_path = public, extensions
as $$
  with q as (
    -- plainto_tsquery ANDs every word, which is far too strict for natural-language
    -- questions; swap & for | so any matching term counts and ranking sorts it out.
    select case when plainto_tsquery('english', query_text)::text = '' then null
                else to_tsquery('english', replace(plainto_tsquery('english', query_text)::text, ' & ', ' | '))
           end as tsq
  ),
  kw as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q.tsq, 32) desc) as r
    from public.chunks c, q
    where q.tsq is not null and c.fts @@ q.tsq
    order by ts_rank_cd(c.fts, q.tsq, 32) desc
    limit candidates
  ),
  dense as (
    select c.id, row_number() over (order by c.embedding <#> query_embedding) as r
    from public.chunks c
    order by c.embedding <#> query_embedding
    limit candidates
  ),
  fused as (
    select coalesce(kw.id, dense.id) as id,
           coalesce(bm25_weight / (rrf_k + kw.r), 0) + coalesce(dense_weight / (rrf_k + dense.r), 0) as score,
           kw.r as kw_rank, dense.r as dense_rank
    from kw full outer join dense on kw.id = dense.id
  )
  select c.id, c.source_id, c.source_title, c.authority, c.ref, c.heading, c.url, c.page,
         c.header, c.body, f.score, f.kw_rank::int, f.dense_rank::int
  from fused f join public.chunks c on c.id = f.id
  order by f.score desc
  limit match_count;
$$;

-- ---------------------------------------------------------------- logging & rate limiting
-- Log every question: this is your future eval set and your debugging trail.
-- Only a salted hash of the IP is stored, never the IP itself.
create table if not exists public.ask_log (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  ip_hash       text,
  question      text,
  retrieved     text[],
  latency_ms    int,
  model         text,
  input_tokens  int,
  output_tokens int,
  status        text
);
create index if not exists ask_log_created_idx on public.ask_log (created_at);
create index if not exists ask_log_ip_idx on public.ask_log (ip_hash, created_at);
alter table public.ask_log enable row level security;

-- A public LLM endpoint without limits is an open wallet. Cap per-IP and global volume.
create or replace function public.check_rate_limit(p_ip_hash text, per_ip_hour int default 15, global_day int default 400)
returns boolean
language sql stable
set search_path = public
as $$
  select (select count(*) from public.ask_log where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') < per_ip_hour
     and (select count(*) from public.ask_log where created_at > now() - interval '1 day') < global_day;
$$;

-- ---------------------------------------------------------------- ingestion
-- Lets scripts/upload.ts load chunks over HTTPS with just the publishable key plus a
-- one-off ingest token (only its SHA-256 is stored here), without handing the
-- all-powerful service-role key to a laptop script.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.ingest_tokens (token_sha256 text primary key, created_at timestamptz default now());

create or replace function public.ingest_chunks(p_token text, p_rows jsonb, p_replace boolean default false)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare n int;
begin
  if not exists (select 1 from private.ingest_tokens where token_sha256 = encode(extensions.digest(p_token, 'sha256'), 'hex')) then
    raise exception 'invalid ingest token' using errcode = '42501';
  end if;
  -- "where true": Supabase's safeupdate guard rejects an unqualified DELETE.
  if p_replace then delete from public.chunks where true; end if;
  insert into public.chunks (id, source_id, source_title, authority, ref, heading, url, page, header, body, context, embedding)
  select r->>'id', r->>'sourceId', r->>'sourceTitle', r->>'authority', r->>'ref', r->>'heading', r->>'url',
         (r->>'page')::int, r->>'header', r->>'body', r->>'context', (r->>'embedding')::extensions.vector(384)
  from jsonb_array_elements(p_rows) r
  on conflict (id) do update set
    source_id = excluded.source_id, source_title = excluded.source_title, authority = excluded.authority,
    ref = excluded.ref, heading = excluded.heading, url = excluded.url, page = excluded.page,
    header = excluded.header, body = excluded.body, context = excluded.context, embedding = excluded.embedding;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Postgres grants EXECUTE on new functions to PUBLIC by default — a classic Supabase
-- footgun (anything in `public` is callable through the REST API). Lock them down.
revoke execute on function public.hybrid_search(text, extensions.vector, int, float, float, int, int) from public, anon, authenticated;
revoke execute on function public.check_rate_limit(text, int, int) from public, anon, authenticated;
revoke execute on function public.ingest_chunks(text, jsonb, boolean) from public, authenticated;
grant  execute on function public.ingest_chunks(text, jsonb, boolean) to anon;  -- token-protected
grant  execute on function public.hybrid_search(text, extensions.vector, int, float, float, int, int) to service_role;
grant  execute on function public.check_rate_limit(text, int, int) to service_role;
