-- VibeMatch step 1: core schema fixes on top of 20261110_init.sql
-- Run AFTER 20261110_init.sql, in the Supabase SQL Editor (or `supabase db push`).
-- Goals: profiles tied to Supabase Auth users, a likes table, RLS on every table,
-- and no way for a signed-in user to edit protected columns (account_status, verification).

-- 1. Profiles belong to Supabase Auth users (email OTP login creates the auth user first)
ALTER TABLE public.profiles ALTER COLUMN id DROP DEFAULT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_id_auth_users_fkey') THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_id_auth_users_fkey
      FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;  -- NOT VALID: old pre-auth test rows are left alone, every new row is enforced
  END IF;
END $$;

-- A brand-new login has no date of birth yet: it is collected in onboarding.
-- The 18+ CHECK stays and still applies as soon as a date is stored.
ALTER TABLE public.profiles ALTER COLUMN date_of_birth DROP NOT NULL;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS intents TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS location_name TEXT,
  ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT FALSE;

-- 2. Likes (discovery: like / pass)
CREATE TABLE IF NOT EXISTS public.likes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    from_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    to_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'like' CHECK (kind IN ('like', 'pass')),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc', NOW()),
    CONSTRAINT no_self_like CHECK (from_user_id <> to_user_id),
    CONSTRAINT unique_like UNIQUE (from_user_id, to_user_id)
);
CREATE INDEX IF NOT EXISTS idx_likes_to_user ON public.likes(to_user_id);

-- 3. Row Level Security on the tables the init migration left open
ALTER TABLE public.likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_interests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users read own profile" ON public.profiles
  FOR SELECT TO authenticated USING (id = auth.uid());
CREATE POLICY "Users insert own profile" ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (id = auth.uid());
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- Column-level lock: clients can only edit harmless profile fields.
-- account_status, is_verified, phone_verified, onboarding_completed are set by the server (service role).
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (display_name, date_of_birth, gender, bio, occupation, education,
              relationship_goal, avatar_path, intents, location_name, updated_at)
  ON public.profiles TO authenticated;

CREATE POLICY "Interests are readable" ON public.interests FOR SELECT TO authenticated USING (is_active);
CREATE POLICY "Users manage own interests" ON public.user_interests
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users see own likes" ON public.likes FOR SELECT TO authenticated USING (from_user_id = auth.uid());
CREATE POLICY "Users send own likes" ON public.likes FOR INSERT TO authenticated WITH CHECK (from_user_id = auth.uid());

CREATE POLICY "Users manage own blocks" ON public.blocks
  FOR ALL TO authenticated USING (blocker_id = auth.uid()) WITH CHECK (blocker_id = auth.uid());

CREATE POLICY "Users file own reports" ON public.reports FOR INSERT TO authenticated WITH CHECK (reporter_id = auth.uid());
CREATE POLICY "Users see own reports" ON public.reports FOR SELECT TO authenticated USING (reporter_id = auth.uid());

CREATE POLICY "Participants see meet proposals" ON public.meet_proposals FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.conversations c JOIN public.matches m ON m.id = c.match_id
          WHERE c.id = meet_proposals.conversation_id AND auth.uid() IN (m.user_a_id, m.user_b_id)));
CREATE POLICY "Participants propose meets" ON public.meet_proposals FOR INSERT TO authenticated WITH CHECK (
  proposed_by = auth.uid() AND EXISTS (SELECT 1 FROM public.conversations c JOIN public.matches m ON m.id = c.match_id
          WHERE c.id = meet_proposals.conversation_id AND auth.uid() IN (m.user_a_id, m.user_b_id)));

-- 4. Harden the matching function (fixed search_path, not callable by anonymous users)
ALTER FUNCTION public.start_talk_now(TEXT, TEXT) SET search_path = public;
REVOKE ALL ON FUNCTION public.start_talk_now(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_talk_now(TEXT, TEXT) TO authenticated;
