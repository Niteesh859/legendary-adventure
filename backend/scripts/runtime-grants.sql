-- Apply as the migration owner after provisioning the film_runtime role.
GRANT SELECT ON users, organizations, memberships, platform_admins, credit_accounts, jobs, projects, assets TO film_runtime;
GRANT INSERT ON users, organizations, memberships, credit_accounts, projects TO film_runtime;
GRANT SELECT, INSERT ON admin_audit TO film_runtime;
GRANT USAGE ON SEQUENCE admin_audit_id_seq TO film_runtime;
GRANT SELECT ON pricing_rules, pricing_rule_ledger, credit_reservations, credit_ledger, provider_controls TO film_runtime;
GRANT INSERT ON jobs TO film_runtime;
GRANT EXECUTE ON FUNCTION lock_mock_provider(), lock_generation_provider(text), reserve_job_credits(uuid, uuid),
  record_manual_credit_grant(uuid, uuid, bigint, text, text, uuid) TO film_runtime;
GRANT EXECUTE ON FUNCTION claim_mock_dispatch(uuid, uuid, integer),
  record_mock_dispatch(uuid, uuid, timestamptz, integer),
  expire_mock_admission(uuid, uuid) TO film_runtime;
GRANT EXECUTE ON FUNCTION claim_mock_execution(uuid, integer), begin_mock_submission(uuid, uuid, uuid),
  record_mock_outcome(uuid, uuid, uuid, text, bigint, jsonb, integer),
  recover_mock_execution(uuid, integer) TO film_runtime;
GRANT EXECUTE ON FUNCTION claim_mock_output(uuid, uuid, integer), release_mock_output_claim(uuid, uuid, uuid),
  settle_mock_output(uuid, uuid, uuid, bigint, text, integer), resolve_mock_dead_letter(uuid) TO film_runtime;
GRANT SELECT (id,job_id,phase,cost_status,usage) ON job_attempts TO film_runtime;
GRANT EXECUTE ON FUNCTION advance_project_purge(uuid, uuid), advance_asset_purge(uuid, uuid),
  begin_storage_cleanup(uuid), finish_storage_cleanup(uuid, text), finish_project_purge(uuid, uuid) TO film_runtime;
GRANT SELECT, INSERT, UPDATE ON storage_inventory TO film_runtime;
GRANT SELECT ON platform_budgets TO film_runtime;
GRANT SELECT (budget_month,actual_cost_micro_usd,exposure_micro_usd) ON job_attempts TO film_runtime;
GRANT UPDATE (is_active, email) ON users TO film_runtime;
GRANT UPDATE ON organizations, projects, assets TO film_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON tts_token_counts TO film_runtime;
GRANT SELECT, INSERT, UPDATE ON tts_token_rate_limits TO film_runtime;
GRANT EXECUTE ON FUNCTION lock_dialogue_pricing_rule(uuid) TO film_runtime;
GRANT EXECUTE ON FUNCTION begin_dialogue_call(uuid,integer,bigint),
  record_dialogue_call(uuid,uuid,uuid,integer,text,integer,integer,integer),
  checkpoint_dialogue_call(uuid,uuid,uuid,integer,integer,text), recover_dialogue_execution(uuid,integer) TO film_runtime;
GRANT SELECT (attempt_id,state,hold_micro_usd,actual_micro_usd) ON dialogue_calls TO film_runtime;
GRANT SELECT (estimated_cost_micro_usd) ON job_attempts TO film_runtime;
GRANT EXECUTE ON FUNCTION claim_dialogue_wake(uuid,integer), record_dialogue_wake(uuid,timestamptz),
  defer_dialogue_recovery(uuid), resolve_dialogue_dead_letter(uuid) TO film_runtime;
GRANT SELECT (ordinal) ON dialogue_calls TO film_runtime;
GRANT EXECUTE ON FUNCTION claim_dialogue_output(uuid,integer), fail_dialogue_output(uuid,uuid,uuid,integer),
  settle_dialogue_output(uuid,uuid,uuid,bigint,text,integer) TO film_runtime;
GRANT SELECT (frames) ON dialogue_calls TO film_runtime;
