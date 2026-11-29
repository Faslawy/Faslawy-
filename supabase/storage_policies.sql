-- ============================================================================
-- FASLAWY v2.0 — Private Supabase Storage Bucket & Policies for Card Templates
-- Files are stored strictly under: card-templates/{teacher_id}/{filename}
-- ============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('card-templates', 'card-templates', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY card_templates_storage_read ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'card-templates'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (storage.foldername(name))[1]::uuid IN (SELECT app.user_teacher_ids())
  );

CREATE POLICY card_templates_storage_insert ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'card-templates'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND app.is_teacher_admin((storage.foldername(name))[1]::uuid)
  );

CREATE POLICY card_templates_storage_delete ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'card-templates'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND app.is_teacher_admin((storage.foldername(name))[1]::uuid)
  );
