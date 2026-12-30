CREATE TABLE public.execution_daily_quota (
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  utc_day date NOT NULL,
  accepted integer NOT NULL CHECK (accepted > 0),
  PRIMARY KEY (user_id, utc_day)
);
