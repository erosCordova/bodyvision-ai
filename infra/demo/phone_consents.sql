ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$');

GRANT SELECT (phone), INSERT (phone), UPDATE (phone) ON public.profiles TO bodyvision_app;

CREATE TABLE public.sandbox_phone_consents (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, profile_id uuid NOT NULL,
 created_by uuid NOT NULL, phone text NOT NULL CHECK(phone ~ '^\+[1-9][0-9]{7,14}$'),
 digest text NOT NULL UNIQUE CHECK(digest ~ '^[0-9a-f]{64}$'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(), link_expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 responded_at timestamptz, expires_at timestamptz, provider_sid text NOT NULL,
 version text NOT NULL DEFAULT 'phone-v1' CHECK(version='phone-v1'),
 FOREIGN KEY(organization_id,profile_id) REFERENCES public.profiles(organization_id,id),
 FOREIGN KEY(organization_id,created_by) REFERENCES public.users(organization_id,id),
 CHECK(status<>'accepted' OR (responded_at IS NOT NULL AND expires_at>responded_at))
);

CREATE INDEX sandbox_phone_consents_lookup ON public.sandbox_phone_consents(organization_id,profile_id,created_at DESC);

ALTER TABLE public.sandbox_phone_consents ENABLE ROW LEVEL SECURITY;

CREATE POLICY phone_consent_read ON public.sandbox_phone_consents FOR SELECT TO bodyvision_app USING (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND public.has_profile_access(profile_id));

CREATE POLICY phone_consent_insert ON public.sandbox_phone_consents FOR INSERT TO bodyvision_app WITH CHECK (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND created_by=NULLIF(current_setting('app.actor_id',true),'')::uuid AND status='pending' AND responded_at IS NULL AND expires_at IS NULL AND public.has_profile_access(profile_id,true));

GRANT SELECT, INSERT ON public.sandbox_phone_consents TO bodyvision_app;

CREATE FUNCTION public.sandbox_phone_ready(p_org uuid,p_profile uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_org=NULLIF(current_setting('app.organization_id',true),'')::uuid
 AND public.has_profile_access(p_profile)
 AND EXISTS(SELECT 1 FROM public.sandbox_phone_consents c JOIN public.profiles p ON p.id=c.profile_id AND p.organization_id=c.organization_id
 WHERE c.organization_id=p_org AND c.profile_id=p_profile AND c.status='accepted' AND c.expires_at>now() AND p.phone=c.phone AND p.status='active')
 $$;

CREATE FUNCTION public.sandbox_phone_public(p_digest text,p_action text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_phone_consents%ROWTYPE; current_phone text; current_status text;
 BEGIN
 SELECT profile_id,organization_id INTO c.profile_id,c.organization_id FROM public.sandbox_phone_consents WHERE digest=p_digest;
 IF NOT FOUND THEN RETURN 'unavailable'; END IF;
 SELECT phone,status::text INTO current_phone,current_status FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 SELECT * INTO c FROM public.sandbox_phone_consents WHERE digest=p_digest FOR UPDATE;
 IF NOT FOUND OR c.status<>'pending' OR c.link_expires_at<=now() OR current_status IS DISTINCT FROM 'active' OR current_phone IS DISTINCT FROM c.phone THEN RETURN 'unavailable'; END IF;
 IF p_action='inspect' THEN RETURN 'pending'; END IF;
 IF p_action NOT IN ('accepted','rejected') THEN RETURN 'unavailable'; END IF;
 UPDATE public.sandbox_phone_consents SET status=p_action,responded_at=now(),expires_at=CASE WHEN p_action='accepted' THEN now()+interval '365 days' ELSE NULL END WHERE id=c.id;
 RETURN p_action;
 END $$;

CREATE FUNCTION public.sandbox_phone_revoke(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_phone_consents%ROWTYPE;
 BEGIN SELECT * INTO c FROM public.sandbox_phone_consents WHERE id=p_id AND organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid;
 IF NOT FOUND OR NOT public.has_profile_access(c.profile_id,true) THEN RETURN false; END IF;
 PERFORM 1 FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 UPDATE public.sandbox_phone_consents SET status='revoked' WHERE id=p_id AND status IN ('accepted','pending');
 RETURN FOUND; END $$;

CREATE FUNCTION public.sandbox_phone_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 BEGIN IF NEW.phone IS DISTINCT FROM OLD.phone THEN UPDATE public.sandbox_phone_consents SET status='revoked' WHERE organization_id=NEW.organization_id AND profile_id=NEW.id AND status IN ('accepted','pending'); END IF; RETURN NEW; END $$;

CREATE TRIGGER sandbox_phone_changed AFTER UPDATE OF phone ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sandbox_phone_changed();

REVOKE ALL ON FUNCTION public.sandbox_phone_ready(uuid,uuid), public.sandbox_phone_public(text,text), public.sandbox_phone_revoke(uuid), public.sandbox_phone_changed() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.sandbox_phone_ready(uuid,uuid), public.sandbox_phone_public(text,text), public.sandbox_phone_revoke(uuid) TO bodyvision_app;

CREATE POLICY sandbox_phone_measurements ON public.measurements AS RESTRICTIVE FOR ALL TO bodyvision_app USING (public.sandbox_phone_ready(organization_id,profile_id)) WITH CHECK (public.sandbox_phone_ready(organization_id,profile_id));

CREATE POLICY sandbox_phone_capture_read ON public.sandbox_capture_objects AS RESTRICTIVE FOR SELECT TO bodyvision_app USING (public.sandbox_phone_ready(organization_id,profile_id));

CREATE POLICY sandbox_phone_capture_insert ON public.sandbox_capture_objects AS RESTRICTIVE FOR INSERT TO bodyvision_app WITH CHECK (public.sandbox_phone_ready(organization_id,profile_id));
