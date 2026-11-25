ALTER TABLE "departments"
  ADD COLUMN "custom_roles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "venture_memberships" DROP CONSTRAINT "venture_roles_allowed";

CREATE FUNCTION public.check_venture_membership_roles()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.departments AS venture
    WHERE venture.id = NEW.venture_id
      AND NEW.roles <@ (ARRAY['CEO', 'CTO', 'COO', 'DEVOPS']::TEXT[] || venture.custom_roles)
  ) THEN
    RAISE EXCEPTION 'Membership roles must be defined for this venture'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'venture_roles_allowed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER venture_roles_allowed
  BEFORE INSERT OR UPDATE OF venture_id, roles ON "venture_memberships"
  FOR EACH ROW EXECUTE FUNCTION public.check_venture_membership_roles();
