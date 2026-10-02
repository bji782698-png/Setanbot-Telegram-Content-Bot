-- Content Store: items + payment requests (settings stored in existing `settings` table)
create table if not exists store_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(12,2) not null check (price > 0),
  image text,
  description text,
  access_message text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists store_payments (
  id uuid primary key default gen_random_uuid(),
  request_id text not null unique,
  item_id uuid not null references store_items(id),
  user_id bigint not null,
  user_label text,
  amount numeric(12,2) not null,
  utr text,
  screenshot_file_id text,
  status text not null default 'awaiting_proof'
    check (status in ('awaiting_proof','pending','approved','rejected')),
  admin_chat_id bigint,
  admin_message_id bigint,
  decided_by bigint,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_store_payments_user_item on store_payments(user_id, item_id, status);
-- A UTR can only be used once for a live (pending/approved) request
create unique index if not exists uq_store_payments_utr_live
  on store_payments(utr) where utr is not null and status in ('pending','approved');

alter table store_items enable row level security;
alter table store_payments enable row level security;
