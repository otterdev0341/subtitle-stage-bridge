CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('coworking','enterprise')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  monthly_quota_seconds integer NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX departments_org_id_idx ON public.departments(org_id);

CREATE TABLE public.organization_members (
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  department_id uuid NULL REFERENCES public.departments(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX organization_members_user_org_idx ON public.organization_members(user_id, org_id);
CREATE INDEX organization_members_department_idx ON public.organization_members(department_id);

CREATE TABLE public.usage_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NULL REFERENCES public.organizations(id),
  code_hash text NOT NULL UNIQUE,
  seconds integer NOT NULL CHECK (seconds > 0),
  valid_days integer NOT NULL CHECK (valid_days > 0),
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  redeemed_room_id uuid NULL REFERENCES public.rooms(id) ON DELETE SET NULL,
  redeemed_by uuid NULL,
  redeemed_at timestamptz NULL,
  expires_at timestamptz NULL
);
CREATE INDEX usage_codes_org_idx ON public.usage_codes(org_id);
CREATE INDEX usage_codes_room_idx ON public.usage_codes(redeemed_room_id);

CREATE TABLE public.time_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NULL REFERENCES public.organizations(id),
  department_id uuid NULL REFERENCES public.departments(id),
  room_id uuid NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  delta_seconds integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('purchase','allocate','reclaim','code_redeem','usage','grace_debt','adjust')),
  code_id uuid NULL REFERENCES public.usage_codes(id),
  expires_at timestamptz NULL,
  actor_id uuid NULL,
  note text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX time_ledger_room_created_idx ON public.time_ledger(room_id, created_at);
CREATE INDEX time_ledger_org_dept_created_idx ON public.time_ledger(org_id, department_id, created_at);
CREATE INDEX time_ledger_department_idx ON public.time_ledger(department_id);
CREATE INDEX time_ledger_code_idx ON public.time_ledger(code_id);

CREATE TABLE public.live_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  seconds_used integer NOT NULL DEFAULT 0,
  ended_at timestamptz NULL
);
CREATE INDEX live_sessions_room_idx ON public.live_sessions(room_id);

CREATE TABLE public.room_secrets (
  room_id uuid PRIMARY KEY REFERENCES public.rooms(id) ON DELETE CASCADE,
  pin_hash text NULL,
  pin_rotated_at timestamptz NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz NULL
);

CREATE TABLE public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NULL,
  room_id uuid NULL,
  actor_id uuid NULL,
  action text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_org_created_idx ON public.audit_log(org_id, created_at);
CREATE INDEX audit_log_room_created_idx ON public.audit_log(room_id, created_at);

ALTER TABLE public.rooms
  ADD COLUMN require_login boolean NOT NULL DEFAULT true,
  ADD COLUMN org_id uuid NULL REFERENCES public.organizations(id),
  ADD COLUMN department_id uuid NULL REFERENCES public.departments(id);
CREATE INDEX rooms_org_idx ON public.rooms(org_id);
CREATE INDEX rooms_department_idx ON public.rooms(department_id);
CREATE INDEX IF NOT EXISTS rooms_owner_idx ON public.rooms(owner_id);

CREATE OR REPLACE FUNCTION public.user_org_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT org_id FROM public.organization_members WHERE user_id = auth.uid();
$$;
CREATE OR REPLACE FUNCTION public.user_admin_org_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT org_id FROM public.organization_members WHERE user_id = auth.uid() AND role IN ('owner','admin');
$$;
REVOKE EXECUTE ON FUNCTION public.user_org_ids() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.user_admin_org_ids() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.user_org_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.user_admin_org_ids() TO authenticated, service_role;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org members read" ON public.organizations FOR SELECT TO authenticated
  USING (id IN (SELECT public.user_org_ids()));
CREATE POLICY "org admins insert" ON public.organizations FOR INSERT TO authenticated
  WITH CHECK (id IN (SELECT public.user_admin_org_ids()));
CREATE POLICY "org admins update" ON public.organizations FOR UPDATE TO authenticated
  USING (id IN (SELECT public.user_admin_org_ids())) WITH CHECK (id IN (SELECT public.user_admin_org_ids()));
CREATE POLICY "org admins delete" ON public.organizations FOR DELETE TO authenticated
  USING (id IN (SELECT public.user_admin_org_ids()));

CREATE POLICY "dept members read" ON public.departments FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.user_org_ids()));
CREATE POLICY "dept admins insert" ON public.departments FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.user_admin_org_ids()));
CREATE POLICY "dept admins update" ON public.departments FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.user_admin_org_ids())) WITH CHECK (org_id IN (SELECT public.user_admin_org_ids()));
CREATE POLICY "dept admins delete" ON public.departments FOR DELETE TO authenticated
  USING (org_id IN (SELECT public.user_admin_org_ids()));

CREATE POLICY "members read" ON public.organization_members FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR org_id IN (SELECT public.user_org_ids()));
CREATE POLICY "members admins insert" ON public.organization_members FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.user_admin_org_ids()));
CREATE POLICY "members admins update" ON public.organization_members FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.user_admin_org_ids())) WITH CHECK (org_id IN (SELECT public.user_admin_org_ids()));
CREATE POLICY "members admins delete" ON public.organization_members FOR DELETE TO authenticated
  USING (org_id IN (SELECT public.user_admin_org_ids()));

CREATE POLICY "codes org admins read" ON public.usage_codes FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.user_admin_org_ids()));

CREATE POLICY "ledger read" ON public.time_ledger FOR SELECT TO authenticated
  USING (room_id IN (SELECT id FROM public.rooms WHERE owner_id = (SELECT auth.uid()))
         OR org_id IN (SELECT public.user_admin_org_ids()));

CREATE POLICY "sessions room owner read" ON public.live_sessions FOR SELECT TO authenticated
  USING (room_id IN (SELECT id FROM public.rooms WHERE owner_id = (SELECT auth.uid())));

CREATE POLICY "audit read" ON public.audit_log FOR SELECT TO authenticated
  USING (room_id IN (SELECT id FROM public.rooms WHERE owner_id = (SELECT auth.uid()))
         OR org_id IN (SELECT public.user_admin_org_ids()));

CREATE OR REPLACE FUNCTION public.room_balance(p_room uuid)
RETURNS TABLE(seconds integer, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    COALESCE(SUM(l.delta_seconds), 0)::integer,
    MIN(l.expires_at) FILTER (WHERE l.delta_seconds > 0 AND l.expires_at > now())
  FROM public.time_ledger l
  WHERE l.room_id = p_room
    AND (l.expires_at IS NULL OR l.expires_at > now())
    AND EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room AND r.owner_id = auth.uid())
  HAVING EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = p_room AND r.owner_id = auth.uid());
$$;
REVOKE EXECUTE ON FUNCTION public.room_balance(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.room_balance(uuid) TO authenticated, service_role;