CREATE FUNCTION public.block_direct_client_room_reopening()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.is_open = false AND NEW.is_open = true AND auth.role() = 'authenticated' THEN
    RAISE EXCEPTION 'Rooms must be reopened through the server' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rooms_block_direct_client_reopening
BEFORE UPDATE ON public.rooms
FOR EACH ROW
EXECUTE FUNCTION public.block_direct_client_room_reopening();

COMMENT ON FUNCTION public.block_direct_client_room_reopening() IS 'Require authenticated clients to reopen rooms through the checked server path; closing, inserts, and service_role updates remain allowed.';

-- Atomic regression checks use only a temporary table; existing rooms are untouched.
DO $$
DECLARE
  previous_role text := current_setting('request.jwt.claim.role', true);
  previous_claims text := current_setting('request.jwt.claims', true);
  test_id uuid := gen_random_uuid();
  old_key uuid;
  new_key uuid;
  blocked boolean := false;
BEGIN
  CREATE TEMPORARY TABLE room_reopening_trigger_test (LIKE public.rooms INCLUDING DEFAULTS) ON COMMIT DROP;
  CREATE TRIGGER rooms_block_direct_client_reopening BEFORE UPDATE ON room_reopening_trigger_test
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_room_reopening();
  CREATE TRIGGER rooms_rotate_signaling_key BEFORE UPDATE ON room_reopening_trigger_test
    FOR EACH ROW EXECUTE FUNCTION public.rotate_room_signaling_key();

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  INSERT INTO room_reopening_trigger_test (id, owner_id, is_open)
    VALUES (test_id, gen_random_uuid(), true);
  SELECT signaling_key INTO old_key FROM room_reopening_trigger_test WHERE id = test_id;

  UPDATE room_reopening_trigger_test SET is_open = false WHERE id = test_id;
  SELECT signaling_key INTO new_key FROM room_reopening_trigger_test WHERE id = test_id;
  IF new_key IS NOT DISTINCT FROM old_key THEN
    RAISE EXCEPTION 'Regression: client closing must rotate the signaling key';
  END IF;
  old_key := new_key;

  BEGIN
    UPDATE room_reopening_trigger_test SET is_open = true WHERE id = test_id;
  EXCEPTION WHEN SQLSTATE '42501' THEN
    IF SQLERRM <> 'Rooms must be reopened through the server' THEN RAISE; END IF;
    blocked := true;
  END;
  IF NOT blocked OR (SELECT is_open FROM room_reopening_trigger_test WHERE id = test_id) THEN
    RAISE EXCEPTION 'Regression: authenticated client reopening must be blocked';
  END IF;

  UPDATE room_reopening_trigger_test SET name = 'trigger regression' WHERE id = test_id;
  SELECT signaling_key INTO new_key FROM room_reopening_trigger_test WHERE id = test_id;
  IF new_key IS DISTINCT FROM old_key THEN
    RAISE EXCEPTION 'Regression: unrelated updates must not rotate the signaling key';
  END IF;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  UPDATE room_reopening_trigger_test SET is_open = true WHERE id = test_id;
  SELECT signaling_key INTO new_key FROM room_reopening_trigger_test WHERE id = test_id;
  IF NOT (SELECT is_open FROM room_reopening_trigger_test WHERE id = test_id)
     OR new_key IS NOT DISTINCT FROM old_key THEN
    RAISE EXCEPTION 'Regression: service_role reopening must succeed and rotate the signaling key';
  END IF;
  old_key := new_key;
  UPDATE room_reopening_trigger_test SET is_open = false WHERE id = test_id;
  SELECT signaling_key INTO new_key FROM room_reopening_trigger_test WHERE id = test_id;
  IF new_key IS NOT DISTINCT FROM old_key THEN
    RAISE EXCEPTION 'Regression: service_role closing must rotate the signaling key';
  END IF;

  PERFORM set_config('request.jwt.claim.role', coalesce(previous_role, ''), true);
  PERFORM set_config('request.jwt.claims', coalesce(previous_claims, ''), true);
END;
$$;