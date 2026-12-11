-- Lock the parent row so FK checks serialize rate publication with v2 admission.
CREATE FUNCTION lock_dialogue_pricing_rule(p_rule uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE((
    SELECT enabled FROM public.pricing_rules
    WHERE id=p_rule AND provider='gemini' AND service='tts'
    FOR UPDATE
  ), false);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lock_dialogue_pricing_rule(uuid) FROM PUBLIC;
