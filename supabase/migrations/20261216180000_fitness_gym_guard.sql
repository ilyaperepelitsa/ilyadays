-- One PostgreSQL statement. The migration runner owns the transaction and ledger.
-- Never COMMIT the caller's transaction. Existing rows, reads and the trigger stay intact.
-- Removing direct write privileges is essential: older clients replay unconditional upserts and deletes.
DO $gym_migration$
DECLARE app_role text;
BEGIN
SET LOCAL lock_timeout = '5s';
-- Drain earlier gym writers before switching permissions. Abort if the table is busy.
LOCK TABLE public.fitness_gyms IN ACCESS EXCLUSIVE MODE;

CREATE SCHEMA IF NOT EXISTS fitness_private;
REVOKE ALL ON SCHEMA fitness_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA fitness_private TO authenticated;

CREATE OR REPLACE FUNCTION fitness_private.write_gym(
  expected_user_id uuid, gym_id uuid, expected_stamp timestamptz, expected_spec jsonb, next_spec jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM expected_user_id OR public.fitness_can_write() IS NOT TRUE THEN
    RAISE EXCEPTION 'Gym owner session required' USING ERRCODE = '42501';
  END IF;
  IF gym_id IS NULL OR (expected_stamp IS NULL) <> (expected_spec IS NULL)
     OR (expected_spec IS NULL AND next_spec IS NULL)
     OR (next_spec IS NOT NULL AND (
       jsonb_typeof(next_spec) IS DISTINCT FROM 'object'
       OR next_spec ->> 'id' IS DISTINCT FROM gym_id::text
       OR jsonb_typeof(next_spec -> 'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(next_spec -> 'available') IS DISTINCT FROM 'array'
       OR jsonb_typeof(next_spec -> 'missing') IS DISTINCT FROM 'array'
       OR jsonb_typeof(next_spec -> 'preferred') IS DISTINCT FROM 'object'
     )) THEN
    RAISE EXCEPTION 'Invalid gym write' USING ERRCODE = '22023';
  END IF;

  -- NULL base means create only. No update or recreation fallback on CAS failure.
  -- PostgreSQL rechecks these predicates after waiting for a concurrent row lock.
  IF expected_spec IS NULL THEN
    INSERT INTO public.fitness_gyms (id, user_id, spec) VALUES (gym_id, actor, next_spec)
      ON CONFLICT (id) DO NOTHING;
  ELSIF next_spec IS NULL THEN
    DELETE FROM public.fitness_gyms AS g
      WHERE g.id = gym_id AND g.user_id = actor AND g.updated_at = expected_stamp AND g.spec = expected_spec;
  ELSE
    UPDATE public.fitness_gyms AS g SET spec = next_spec
      WHERE g.id = gym_id AND g.user_id = actor AND g.updated_at = expected_stamp AND g.spec = expected_spec;
  END IF;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION fitness_private.write_gym(uuid, uuid, timestamptz, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fitness_private.write_gym(uuid, uuid, timestamptz, jsonb, jsonb) TO authenticated;

-- Expose only the invoker wrapper through PostgREST. The private function also checks the
-- signed-in user because a definer can bypass RLS. No caller-supplied owner is ever written.
CREATE OR REPLACE FUNCTION public.fitness_write_gym(
  expected_user_id uuid, gym_id uuid, expected_stamp timestamptz, expected_spec jsonb, next_spec jsonb
) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT fitness_private.write_gym(expected_user_id, gym_id, expected_stamp, expected_spec, next_spec);
$$;
REVOKE ALL ON FUNCTION public.fitness_write_gym(uuid, uuid, timestamptz, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_write_gym(uuid, uuid, timestamptz, jsonb, jsonb) TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.fitness_gyms FROM PUBLIC, anon, authenticated;

-- An inherited grant would leave a legacy path open. Abort the installation in that case.
FOREACH app_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_any_column_privilege(app_role, 'public.fitness_gyms', 'INSERT, UPDATE')
       OR has_table_privilege(app_role, 'public.fitness_gyms', 'DELETE, TRUNCATE') THEN
      RAISE EXCEPTION 'Unexpected gym write grants for %', app_role;
    END IF;
END LOOP;

NOTIFY pgrst, 'reload schema';
END;
$gym_migration$;
