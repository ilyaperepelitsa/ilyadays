-- One transactional statement. No data changes or new direct table privileges.
-- The v1 entry points retain their grants and continue to handle edits/deletes.
DO $migration$
BEGIN
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.fitness_gyms IN ACCESS EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION fitness_private.write_gym_reviewed(
  expected_user_id uuid, gym_id uuid, expected_stamp timestamptz, expected_spec jsonb, next_spec jsonb, reviewed jsonb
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

  -- Inventory observations include read-only imports from Notes. The earlier
  -- client used an up-to-date CAS base even for a draft made before another add.
  -- Require the original reviewed inputs as well. The conditional write below
  -- compares this same expected_spec under the row lock, including the owner.
  IF expected_spec IS NOT NULL AND next_spec IS NOT NULL THEN
    IF jsonb_typeof(coalesce(next_spec->'inventory','[]')) <> 'array'
       OR jsonb_typeof(coalesce(expected_spec->'inventory','[]')) <> 'array' THEN
      RETURN false;
    END IF;
    IF expected_spec->'notes' IS DISTINCT FROM next_spec->'notes'
       OR expected_spec->'name' IS DISTINCT FROM next_spec->'name'
       OR expected_spec->'hiddenInventoryIds' IS DISTINCT FROM next_spec->'hiddenInventoryIds'
       OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(next_spec->'inventory') AS n(item)
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(expected_spec->'inventory') AS b(item)
                        WHERE b.item->>'id' = n.item->>'id'
                          AND b.item->'name' IS NOT DISTINCT FROM n.item->'name'
                          AND b.item->'categoryId' IS NOT DISTINCT FROM n.item->'categoryId'
                          AND b.item->'leaveUnclassified' IS NOT DISTINCT FROM n.item->'leaveUnclassified')
    ) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(expected_spec->'inventory') AS b(item)
      WHERE b.item->>'id' LIKE 'note:%'
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(next_spec->'inventory') AS n(item)
                        WHERE b.item->>'id' = n.item->>'id')
    ) THEN
      IF reviewed IS DISTINCT FROM jsonb_build_object(
        'inventory', coalesce(expected_spec->'inventory','[]'::jsonb),
        'hiddenInventoryIds', coalesce(expected_spec->'hiddenInventoryIds','[]'::jsonb),
        'name', expected_spec->>'name', 'notes', coalesce(expected_spec->>'notes','')
      ) THEN RETURN false; END IF;

      -- Equal labels or categories are candidates for review, not a uniqueness
      -- constraint on machines. Preserve separate IDs when the user saw both.
      IF EXISTS (
        WITH old_items AS (SELECT value AS item FROM jsonb_array_elements(expected_spec->'inventory')),
             proposed AS (
               SELECT value AS item, value->>'id' AS id,
                      NOT EXISTS (SELECT 1 FROM old_items WHERE item->>'id'=value->>'id') AS added
               FROM jsonb_array_elements(next_spec->'inventory')
             )
        SELECT 1 FROM proposed a
        WHERE a.added AND (
          nullif(a.id, '') IS NULL OR (SELECT count(*) FROM proposed WHERE id=a.id) <> 1 OR
          EXISTS (
            SELECT 1 FROM proposed b WHERE b.id <> a.id
            AND (a.item->>'categoryId' = b.item->>'categoryId'
              OR (nullif(btrim(a.item->>'name'),'') IS NOT NULL
                AND lower(btrim(a.item->>'name')) = lower(btrim(b.item->>'name'))))
            AND NOT (coalesce(a.item->'distinctFrom','[]') @> jsonb_build_array(b.id))
            AND NOT (b.added AND coalesce(b.item->'distinctFrom','[]') @> jsonb_build_array(a.id))
          )
        )
      ) THEN RETURN false; END IF;
    END IF;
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

REVOKE ALL ON FUNCTION fitness_private.write_gym_reviewed(uuid,uuid,timestamptz,jsonb,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fitness_private.write_gym_reviewed(uuid,uuid,timestamptz,jsonb,jsonb,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION fitness_private.write_gym(
  expected_user_id uuid, gym_id uuid, expected_stamp timestamptz, expected_spec jsonb, next_spec jsonb
) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT fitness_private.write_gym_reviewed(expected_user_id, gym_id, expected_stamp, expected_spec, next_spec, NULL);
$$;

CREATE OR REPLACE FUNCTION public.fitness_write_gym_reviewed(
  expected_user_id uuid, gym_id uuid, expected_stamp timestamptz, expected_spec jsonb, next_spec jsonb, reviewed jsonb
) RETURNS boolean
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT fitness_private.write_gym_reviewed(expected_user_id, gym_id, expected_stamp, expected_spec, next_spec, reviewed);
$$;
REVOKE ALL ON FUNCTION public.fitness_write_gym_reviewed(uuid,uuid,timestamptz,jsonb,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_write_gym_reviewed(uuid,uuid,timestamptz,jsonb,jsonb,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
END;
$migration$;
