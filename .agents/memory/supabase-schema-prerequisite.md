---
name: Supabase schema prerequisite
description: External Supabase tables must be provisioned before the long-polling bot can bootstrap.
---

The Telegram bot intentionally fails startup when the canonical Supabase schema is missing; the service-role credential can access tables but does not create them.

**Why:** A Replit workflow reached Supabase successfully but could not bootstrap the super admin until the migration had been run in the new project.

**How to apply:** Apply `telegram-bot/supabase/migrations/20260920000000_initial_schema.sql` in the target Supabase SQL Editor before starting the bot or deploying to Render.