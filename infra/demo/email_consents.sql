ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text CHECK (email IS NULL OR (length(email)<=254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+);

GRANT SELECT (email), INSERT (email), UPDATE (email) ON public.profiles TO bodyvision_app;

CREATE TABLE public.sandbox_email_consents (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, profile_id uuid NOT NULL,
 created_by uuid NOT NULL, email text NOT NULL CHECK(length(email)<=254 AND email ~ '^\+[1-9][0-9]{7,14}$'),
 digest text NOT NULL UNIQUE CHECK(digest ~ '^[0-9a-f]{64}$'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(), link_expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 responded_at timestamptz, expires_at timestamptz, provider_sid text NOT NULL,
 version text NOT NULL DEFAULT 'email-v1' CHECK(version='email-v1'),
 FOREIGN KEY(organization_id,profile_id) REFERENCES public.profiles(organization_id,id),
 FOREIGN KEY(organization_id,created_by) REFERENCES public.users(organization_id,id),
 CHECK(status<>'accepted' OR (responded_at IS NOT NULL AND expires_at>responded_at))
);

CREATE INDEX sandbox_email_consents_lookup ON public.sandbox_email_consents(organization_id,profile_id,created_at DESC);

ALTER TABLE public.sandbox_email_consents ENABLE ROW LEVEL SECURITY;

CREATE POLICY email_consent_read ON public.sandbox_email_consents FOR SELECT TO bodyvision_app USING (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND public.has_profile_access(profile_id));

CREATE POLICY email_consent_insert ON public.sandbox_email_consents FOR INSERT TO bodyvision_app WITH CHECK (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND created_by=NULLIF(current_setting('app.actor_id',true),'')::uuid AND status='pending' AND responded_at IS NULL AND expires_at IS NULL AND public.has_profile_access(profile_id,true));

GRANT SELECT, INSERT ON public.sandbox_email_consents TO bodyvision_app;

CREATE FUNCTION public.sandbox_email_ready(p_org uuid,p_profile uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_org=NULLIF(current_setting('app.organization_id',true),'')::uuid
 AND public.has_profile_access(p_profile)
 AND EXISTS(SELECT 1 FROM public.sandbox_email_consents c JOIN public.profiles p ON p.id=c.profile_id AND p.organization_id=c.organization_id
 WHERE c.organization_id=p_org AND c.profile_id=p_profile AND c.status='accepted' AND c.expires_at>now() AND p.email=c.email AND p.status='active')
 $$;

CREATE FUNCTION public.sandbox_email_public(p_digest text,p_action text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_email_consents%ROWTYPE; current_email text; current_status text;
 BEGIN
 SELECT profile_id,organization_id INTO c.profile_id,c.organization_id FROM public.sandbox_email_consents WHERE digest=p_digest;
 IF NOT FOUND THEN RETURN 'unavailable'; END IF;
 SELECT email,status::text INTO current_email,current_status FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 SELECT * INTO c FROM public.sandbox_email_consents WHERE digest=p_digest FOR UPDATE;
 IF NOT FOUND OR c.status<>'pending' OR c.link_expires_at<=now() OR current_status IS DISTINCT FROM 'active' OR current_email IS DISTINCT FROM c.email THEN RETURN 'unavailable'; END IF;
 IF p_action='inspect' THEN RETURN 'pending'; END IF;
 IF p_action NOT IN ('accepted','rejected') THEN RETURN 'unavailable'; END IF;
 UPDATE public.sandbox_email_consents SET status=p_action,responded_at=now(),expires_at=CASE WHEN p_action='accepted' THEN now()+interval '365 days' ELSE NULL END WHERE id=c.id;
 RETURN p_action;
 END $$;

CREATE FUNCTION public.sandbox_email_revoke(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_email_consents%ROWTYPE;
 BEGIN SELECT * INTO c FROM public.sandbox_email_consents WHERE id=p_id AND organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid;
 IF NOT FOUND OR NOT public.has_profile_access(c.profile_id,true) THEN RETURN false; END IF;
 PERFORM 1 FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 UPDATE public.sandbox_email_consents SET status='revoked' WHERE id=p_id AND status IN ('accepted','pending');
 RETURN FOUND; END $$;

CREATE FUNCTION public.sandbox_email_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 BEGIN IF NEW.email IS DISTINCT FROM OLD.email THEN UPDATE public.sandbox_email_consents SET status='revoked' WHERE organization_id=NEW.organization_id AND profile_id=NEW.id AND status IN ('accepted','pending'); END IF; RETURN NEW; END $$;

CREATE TRIGGER sandbox_email_changed AFTER UPDATE OF email ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sandbox_email_changed();

REVOKE ALL ON FUNCTION public.sandbox_email_ready(uuid,uuid), public.sandbox_email_public(text,text), public.sandbox_email_revoke(uuid), public.sandbox_email_changed() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.sandbox_email_ready(uuid,uuid), public.sandbox_email_public(text,text), public.sandbox_email_revoke(uuid) TO bodyvision_app;

DROP POLICY sandbox_phone_measurements ON public.measurements;

DROP POLICY sandbox_phone_capture_read ON public.sandbox_capture_objects;

DROP POLICY sandbox_phone_capture_insert ON public.sandbox_capture_objects;

REVOKE EXECUTE ON FUNCTION public.sandbox_phone_public(text,text), public.sandbox_phone_ready(uuid,uuid), public.sandbox_phone_revoke(uuid) FROM bodyvision_app;

REVOKE INSERT ON public.sandbox_phone_consents FROM bodyvision_app;

CREATE POLICY sandbox_email_measurements ON public.measurements AS RESTRICTIVE FOR ALL TO bodyvision_app USING (public.sandbox_email_ready(organization_id,profile_id)) WITH CHECK (public.sandbox_email_ready(organization_id,profile_id));

CREATE POLICY sandbox_email_capture_read ON public.sandbox_capture_objects AS RESTRICTIVE FOR SELECT TO bodyvision_app USING (public.sandbox_email_ready(organization_id,profile_id));

CREATE POLICY sandbox_email_capture_insert ON public.sandbox_capture_objects AS RESTRICTIVE FOR INSERT TO bodyvision_app WITH CHECK (public.sandbox_email_ready(organization_id,profile_id));
);

GRANT SELECT (email), INSERT (email), UPDATE (email) ON public.profiles TO bodyvision_app;

CREATE TABLE public.sandbox_email_consents (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, profile_id uuid NOT NULL,
 created_by uuid NOT NULL, email text NOT NULL CHECK(email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+),
 digest text NOT NULL UNIQUE CHECK(digest ~ '^[0-9a-f]{64}$'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(), link_expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 responded_at timestamptz, expires_at timestamptz, provider_sid text NOT NULL,
 version text NOT NULL DEFAULT 'email-v1' CHECK(version='email-v1'),
 FOREIGN KEY(organization_id,profile_id) REFERENCES public.profiles(organization_id,id),
 FOREIGN KEY(organization_id,created_by) REFERENCES public.users(organization_id,id),
 CHECK(status<>'accepted' OR (responded_at IS NOT NULL AND expires_at>responded_at))
);

CREATE INDEX sandbox_email_consents_lookup ON public.sandbox_email_consents(organization_id,profile_id,created_at DESC);

ALTER TABLE public.sandbox_email_consents ENABLE ROW LEVEL SECURITY;

CREATE POLICY email_consent_read ON public.sandbox_email_consents FOR SELECT TO bodyvision_app USING (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND public.has_profile_access(profile_id));

CREATE POLICY email_consent_insert ON public.sandbox_email_consents FOR INSERT TO bodyvision_app WITH CHECK (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND created_by=NULLIF(current_setting('app.actor_id',true),'')::uuid AND status='pending' AND responded_at IS NULL AND expires_at IS NULL AND public.has_profile_access(profile_id,true));

GRANT SELECT, INSERT ON public.sandbox_email_consents TO bodyvision_app;

CREATE FUNCTION public.sandbox_email_ready(p_org uuid,p_profile uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_org=NULLIF(current_setting('app.organization_id',true),'')::uuid
 AND public.has_profile_access(p_profile)
 AND EXISTS(SELECT 1 FROM public.sandbox_email_consents c JOIN public.profiles p ON p.id=c.profile_id AND p.organization_id=c.organization_id
 WHERE c.organization_id=p_org AND c.profile_id=p_profile AND c.status='accepted' AND c.expires_at>now() AND p.email=c.email AND p.status='active')
 $$;

CREATE FUNCTION public.sandbox_email_public(p_digest text,p_action text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_email_consents%ROWTYPE; current_email text; current_status text;
 BEGIN
 SELECT profile_id,organization_id INTO c.profile_id,c.organization_id FROM public.sandbox_email_consents WHERE digest=p_digest;
 IF NOT FOUND THEN RETURN 'unavailable'; END IF;
 SELECT email,status::text INTO current_email,current_status FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 SELECT * INTO c FROM public.sandbox_email_consents WHERE digest=p_digest FOR UPDATE;
 IF NOT FOUND OR c.status<>'pending' OR c.link_expires_at<=now() OR current_status IS DISTINCT FROM 'active' OR current_email IS DISTINCT FROM c.email THEN RETURN 'unavailable'; END IF;
 IF p_action='inspect' THEN RETURN 'pending'; END IF;
 IF p_action NOT IN ('accepted','rejected') THEN RETURN 'unavailable'; END IF;
 UPDATE public.sandbox_email_consents SET status=p_action,responded_at=now(),expires_at=CASE WHEN p_action='accepted' THEN now()+interval '365 days' ELSE NULL END WHERE id=c.id;
 RETURN p_action;
 END $$;

CREATE FUNCTION public.sandbox_email_revoke(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_email_consents%ROWTYPE;
 BEGIN SELECT * INTO c FROM public.sandbox_email_consents WHERE id=p_id AND organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid;
 IF NOT FOUND OR NOT public.has_profile_access(c.profile_id,true) THEN RETURN false; END IF;
 PERFORM 1 FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 UPDATE public.sandbox_email_consents SET status='revoked' WHERE id=p_id AND status IN ('accepted','pending');
 RETURN FOUND; END $$;

CREATE FUNCTION public.sandbox_email_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 BEGIN IF NEW.email IS DISTINCT FROM OLD.email THEN UPDATE public.sandbox_email_consents SET status='revoked' WHERE organization_id=NEW.organization_id AND profile_id=NEW.id AND status IN ('accepted','pending'); END IF; RETURN NEW; END $$;

CREATE TRIGGER sandbox_email_changed AFTER UPDATE OF email ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sandbox_email_changed();

REVOKE ALL ON FUNCTION public.sandbox_email_ready(uuid,uuid), public.sandbox_email_public(text,text), public.sandbox_email_revoke(uuid), public.sandbox_email_changed() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.sandbox_email_ready(uuid,uuid), public.sandbox_email_public(text,text), public.sandbox_email_revoke(uuid) TO bodyvision_app;

CREATE POLICY sandbox_email_measurements ON public.measurements AS RESTRICTIVE FOR ALL TO bodyvision_app USING (public.sandbox_email_ready(organization_id,profile_id)) WITH CHECK (public.sandbox_email_ready(organization_id,profile_id));

CREATE POLICY sandbox_email_capture_read ON public.sandbox_capture_objects AS RESTRICTIVE FOR SELECT TO bodyvision_app USING (public.sandbox_email_ready(organization_id,profile_id));

CREATE POLICY sandbox_email_capture_insert ON public.sandbox_capture_objects AS RESTRICTIVE FOR INSERT TO bodyvision_app WITH CHECK (public.sandbox_email_ready(organization_id,profile_id));
),
 digest text NOT NULL UNIQUE CHECK(digest ~ '^[0-9a-f]{64}$'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(), link_expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 responded_at timestamptz, expires_at timestamptz, provider_sid text NOT NULL,
 version text NOT NULL DEFAULT 'email-v1' CHECK(version='email-v1'),
 FOREIGN KEY(organization_id,profile_id) REFERENCES public.profiles(organization_id,id),
 FOREIGN KEY(organization_id,created_by) REFERENCES public.users(organization_id,id),
 CHECK(status<>'accepted' OR (responded_at IS NOT NULL AND expires_at>responded_at))
);

CREATE INDEX sandbox_email_consents_lookup ON public.sandbox_email_consents(organization_id,profile_id,created_at DESC);

ALTER TABLE public.sandbox_email_consents ENABLE ROW LEVEL SECURITY;

CREATE POLICY email_consent_read ON public.sandbox_email_consents FOR SELECT TO bodyvision_app USING (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND public.has_profile_access(profile_id));

CREATE POLICY email_consent_insert ON public.sandbox_email_consents FOR INSERT TO bodyvision_app WITH CHECK (organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid AND created_by=NULLIF(current_setting('app.actor_id',true),'')::uuid AND status='pending' AND responded_at IS NULL AND expires_at IS NULL AND public.has_profile_access(profile_id,true));

GRANT SELECT, INSERT ON public.sandbox_email_consents TO bodyvision_app;

CREATE FUNCTION public.sandbox_email_ready(p_org uuid,p_profile uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_org=NULLIF(current_setting('app.organization_id',true),'')::uuid
 AND public.has_profile_access(p_profile)
 AND EXISTS(SELECT 1 FROM public.sandbox_email_consents c JOIN public.profiles p ON p.id=c.profile_id AND p.organization_id=c.organization_id
 WHERE c.organization_id=p_org AND c.profile_id=p_profile AND c.status='accepted' AND c.expires_at>now() AND p.email=c.email AND p.status='active')
 $$;

CREATE FUNCTION public.sandbox_email_public(p_digest text,p_action text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_email_consents%ROWTYPE; current_email text; current_status text;
 BEGIN
 SELECT profile_id,organization_id INTO c.profile_id,c.organization_id FROM public.sandbox_email_consents WHERE digest=p_digest;
 IF NOT FOUND THEN RETURN 'unavailable'; END IF;
 SELECT email,status::text INTO current_email,current_status FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 SELECT * INTO c FROM public.sandbox_email_consents WHERE digest=p_digest FOR UPDATE;
 IF NOT FOUND OR c.status<>'pending' OR c.link_expires_at<=now() OR current_status IS DISTINCT FROM 'active' OR current_email IS DISTINCT FROM c.email THEN RETURN 'unavailable'; END IF;
 IF p_action='inspect' THEN RETURN 'pending'; END IF;
 IF p_action NOT IN ('accepted','rejected') THEN RETURN 'unavailable'; END IF;
 UPDATE public.sandbox_email_consents SET status=p_action,responded_at=now(),expires_at=CASE WHEN p_action='accepted' THEN now()+interval '365 days' ELSE NULL END WHERE id=c.id;
 RETURN p_action;
 END $$;

CREATE FUNCTION public.sandbox_email_revoke(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 DECLARE c public.sandbox_email_consents%ROWTYPE;
 BEGIN SELECT * INTO c FROM public.sandbox_email_consents WHERE id=p_id AND organization_id=NULLIF(current_setting('app.organization_id',true),'')::uuid;
 IF NOT FOUND OR NOT public.has_profile_access(c.profile_id,true) THEN RETURN false; END IF;
 PERFORM 1 FROM public.profiles WHERE id=c.profile_id AND organization_id=c.organization_id FOR UPDATE;
 UPDATE public.sandbox_email_consents SET status='revoked' WHERE id=p_id AND status IN ('accepted','pending');
 RETURN FOUND; END $$;

CREATE FUNCTION public.sandbox_email_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 BEGIN IF NEW.email IS DISTINCT FROM OLD.email THEN UPDATE public.sandbox_email_consents SET status='revoked' WHERE organization_id=NEW.organization_id AND profile_id=NEW.id AND status IN ('accepted','pending'); END IF; RETURN NEW; END $$;

CREATE TRIGGER sandbox_email_changed AFTER UPDATE OF email ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sandbox_email_changed();

REVOKE ALL ON FUNCTION public.sandbox_email_ready(uuid,uuid), public.sandbox_email_public(text,text), public.sandbox_email_revoke(uuid), public.sandbox_email_changed() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.sandbox_email_ready(uuid,uuid), public.sandbox_email_public(text,text), public.sandbox_email_revoke(uuid) TO bodyvision_app;

CREATE POLICY sandbox_email_measurements ON public.measurements AS RESTRICTIVE FOR ALL TO bodyvision_app USING (public.sandbox_email_ready(organization_id,profile_id)) WITH CHECK (public.sandbox_email_ready(organization_id,profile_id));

CREATE POLICY sandbox_email_capture_read ON public.sandbox_capture_objects AS RESTRICTIVE FOR SELECT TO bodyvision_app USING (public.sandbox_email_ready(organization_id,profile_id));

CREATE POLICY sandbox_email_capture_insert ON public.sandbox_capture_objects AS RESTRICTIVE FOR INSERT TO bodyvision_app WITH CHECK (public.sandbox_email_ready(organization_id,profile_id));
