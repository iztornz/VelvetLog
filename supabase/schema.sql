-- เปิดใช้งาน pgvector สำหรับค้นหา Log 100% แบบ Semantic Recall
create extension if not exists vector;

-- 1. ตารางตัวละครหญิง + Expression Pack + Tier 2 Memory Ledger
create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role_title text not null default '',
  persona_prompt text not null,
  scenario_prompt text not null default '',
  voice_name text not null default 'Aoede',
  background_url text default '',
  expressions jsonb not null default '{
    "neutral": "",
    "happy": "",
    "shy": "",
    "pout": "",
    "sad": "",
    "surprised": ""
  }'::jsonb,
  memory_ledger jsonb not null default '{
    "user_nickname": "",
    "relationship_level": 10,
    "permanent_facts": [],
    "promises": [],
    "shared_memories": []
  }'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. ตารางห้องสนทนา (รองรับทั้ง Episode และ 1:1 Soul)
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references public.characters(id) on delete cascade,
  mode text not null default 'episode' check (mode in ('episode', 'soul')),
  title text not null default 'New Story',
  current_mood text not null default 'neutral',
  scene_note text not null default '',
  turn_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. ตาราง Log สนทนา 100% (ไม่ลบข้อมูลอัตโนมัติ เก็บถาวรจนกว่าผู้ใช้จะสั่งลบ)
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  character_id uuid not null references public.characters(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  mood_tag text default 'neutral',
  choices jsonb not null default '[]'::jsonb,
  audio_url text default null,
  embedding vector(768),
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_session_created
  on public.messages (session_id, created_at desc);

create index if not exists idx_messages_embedding_hnsw
  on public.messages using hnsw (embedding vector_cosine_ops);

-- 4. RPC สำหรับ Tier 3 Semantic Archive Recall (ดึงข้อความเก่าที่เกี่ยวข้องโดยไม่ซ้ำกับ Tier 1)
create or replace function public.match_session_messages(
  p_session_id uuid,
  p_query_embedding vector(768),
  p_match_count integer default 6,
  p_exclude_ids uuid[] default '{}'
)
returns table (
  id uuid,
  role text,
  content text,
  created_at timestamptz,
  similarity float
)
language sql stable as $$
  select
    m.id,
    m.role,
    m.content,
    m.created_at,
    1 - (m.embedding <=> p_query_embedding) as similarity
  from public.messages m
  where m.session_id = p_session_id
    and m.embedding is not null
    and not (m.id = any(p_exclude_ids))
  order by m.embedding <=> p_query_embedding
  limit p_match_count;
$$;

-- 5. สร้าง Storage Buckets สำหรับภาพตัวละครและแคชไฟล์เสียง TTS
insert into storage.buckets (id, name, public)
values ('character-assets', 'character-assets', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('tts-cache', 'tts-cache', true)
on conflict (id) do nothing;
