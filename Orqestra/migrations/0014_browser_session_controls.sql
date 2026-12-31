ALTER TABLE public.browser_sessions ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.browser_sessions ADD CONSTRAINT browser_sessions_public_id UNIQUE (id);
