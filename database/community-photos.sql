BEGIN;
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
VALUES ('nswer-member-photos','nswer-member-photos',false,1048576,ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE SET public=false, file_size_limit=1048576, allowed_mime_types=ARRAY['image/jpeg'];

CREATE SCHEMA IF NOT EXISTS nswer_internal;
REVOKE ALL ON SCHEMA nswer_internal FROM PUBLIC;
GRANT USAGE ON SCHEMA nswer_internal TO authenticated;
CREATE OR REPLACE FUNCTION nswer_internal.may_publish_photo(object_name text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor text := auth.uid();
  parts text[] := string_to_array(object_name,'/');
  members text[] := string_to_array(parts[3],'+');
BEGIN
  IF actor IS NULL OR coalesce(auth.jwt()->>'is_anonymous','false')='true'
    OR cardinality(parts)<>4 OR parts[1]<>actor
    OR parts[2] NOT IN ('ad-mare','entwurf','fgc','expergo','party-o-clock','fe3o4-break','fe3o4-stick-out','fe3o4-forward','blue-valentine','heavy-serenade','strange-muse')
    OR parts[4] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
    OR cardinality(members) NOT BETWEEN 1 AND 6
    OR NOT (members <@ ARRAY['LILY','HAEWON','SULLYOON','BAE','JIWOO','KYUJIN'])
    OR cardinality(members)<>(SELECT count(DISTINCT m) FROM unnest(members) AS m)
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.owner_id=actor AND btrim(p.nickname)<>'')
  THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('nswer-photo:'||actor,0));
  RETURN NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='nswer-member-photos'
    AND o.owner_id=actor AND o.created_at>now()-interval '24 hours' OFFSET 99);
END;
$$;
REVOKE ALL ON FUNCTION nswer_internal.may_publish_photo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nswer_internal.may_publish_photo(text) TO authenticated;
DROP POLICY IF EXISTS nswer_photo_insert ON storage.objects;
CREATE POLICY nswer_photo_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id='nswer-member-photos' AND owner_id=auth.uid() AND nswer_internal.may_publish_photo(name));
DROP POLICY IF EXISTS nswer_photo_read ON storage.objects;
CREATE POLICY nswer_photo_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id='nswer-member-photos' AND auth.uid() IS NOT NULL AND coalesce(auth.jwt()->>'is_anonymous','false')<>'true');
-- This owner-executed view exposes the uploader's nickname, without granting access to private profiles.
CREATE OR REPLACE VIEW public.nswer_member_photos WITH (security_barrier=true) AS
SELECT o.id,o.name AS object_path,o.created_at,p.nickname AS author
FROM storage.objects o JOIN public.profiles p ON p.owner_id=o.owner_id
WHERE o.bucket_id='nswer-member-photos' AND auth.uid() IS NOT NULL AND coalesce(auth.jwt()->>'is_anonymous','false')<>'true';
REVOKE ALL ON public.nswer_member_photos FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.nswer_member_photos TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
