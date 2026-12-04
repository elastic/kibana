/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import {
  SIEM_RULE_MIGRATIONS_PATH,
  SIEM_RULE_MIGRATION_PATH,
} from '../../../../../../common/siem_migrations/constants';
import type {
  CreateQRadarRuleMigrationRulesRequestBody,
  CreateRuleMigrationResponse,
  CreateSentinelRuleMigrationRulesRequestBody,
  GetRuleMigrationResourcesMissingResponse,
} from '../../../../../../common/siem_migrations/model/api/rules/rule_migration.gen';
import type { SelfClient, SelfClientResponse } from '../../../../../common/self_client/self_client';
import { EMPTY_RULES_ERROR_MESSAGE } from '../../common/file_errors';
import { RULES_FILE_BY_VENDOR } from '../../common/chat_create';
import { withMigrationId, readMissingResources } from './read_missing_resources';

/**
 * Response body of `POST .../{migration_id}/{vendor}/rules` — the routes return
 * `{ message, count }` (rules/api/rules/sentinel/create.ts, rules/api/rules/qradar/create.ts);
 * only `count` is consumed here.
 */
interface AddRulesResponse {
  count: number;
}

/** The rules export to add, tagged with the vendor whose rules route receives it. */
export type RuleMigrationRules =
  | { vendor: 'microsoft-sentinel'; body: CreateSentinelRuleMigrationRulesRequestBody }
  | { vendor: 'qradar'; body: CreateQRadarRuleMigrationRulesRequestBody };

export type CreateRuleMigrationResult =
  | {
      ok: true;
      migrationId: string;
      count: number;
      /** `undefined` means the advisory read failed — "unknown", never "nothing missing". */
      missingResources: GetRuleMigrationResourcesMissingResponse | undefined;
    }
  | { ok: false; response: SelfClientResponse & { ok: false } };

/**
 * Replays the browser's rule-migration creation flow
 * (`RuleMigrationsService.createRuleMigration` for the given vendor) against the same internal
 * routes, via the self-client: `PUT SIEM_RULE_MIGRATIONS_PATH { name }`, then a single `POST`
 * of the export to the vendor's rules route (`.../sentinel/rules { resources }` or
 * `.../qradar/rules { xml }`), then — mirroring the client's post-create refresh — a `GET` of
 * the missing resources for the skill's resources report.
 *
 * Going through the internal routes (rather than the rules client directly) keeps route authz,
 * validation, the vendor rules parser / `RuleResourceIdentifier` processing and the audit
 * logging exactly as they are. Browser-only telemetry (`reportSetupMigrationCreated`) is not
 * replicated.
 *
 * @throws `Error` with the client's `EMPTY_RULES_ERROR` wording when the export is empty
 * (no Sentinel resources, or empty QRadar XML) — before any route is called, same as the client.
 *
 * Route failures return `{ ok: false, response }`. When the migration was already created, a
 * best-effort rollback `DELETE` runs first (same as the client's catch block); the add-rules
 * error is returned even when the rollback fails.
 */
export const createRuleMigration = async ({
  callSelfClient,
  request,
  name,
  rules,
}: {
  callSelfClient: SelfClient;
  request: KibanaRequest;
  name: string;
  rules: RuleMigrationRules;
}): Promise<CreateRuleMigrationResult> => {
  // The client's empty checks (rule_migrations_service.ts:150-152,165-167)
  const isEmpty = rules.vendor === 'qradar' ? !rules.body.xml : !rules.body.resources.length;
  if (isEmpty) {
    throw new Error(EMPTY_RULES_ERROR_MESSAGE);
  }

  const createResponse = await callSelfClient<CreateRuleMigrationResponse>(
    request,
    SIEM_RULE_MIGRATIONS_PATH,
    { method: 'PUT', body: { name } }
  );
  if (!createResponse.ok) {
    // No migration was created, so there is nothing to roll back.
    return { ok: false, response: createResponse };
  }

  const migrationId = createResponse.body.migration_id;

  const addResponse = await callSelfClient<AddRulesResponse>(
    request,
    withMigrationId(RULES_FILE_BY_VENDOR[rules.vendor].path, migrationId),
    { method: 'POST', body: rules.body }
  );
  if (!addResponse.ok) {
    // Best-effort rollback of the half-created migration, mirroring the client's
    // `api.deleteMigration({ migrationId }).catch(() => {})`.
    await callSelfClient(request, withMigrationId(SIEM_RULE_MIGRATION_PATH, migrationId), {
      method: 'DELETE',
    }).catch(() => {});
    return { ok: false, response: addResponse };
  }

  // Advisory read for the skill's missing-resources report. The migration is fully created at
  // this point, so a failure here must not roll it back — missing resources can be re-listed
  // later via the get_missing_rule_migration_resources tool.
  const missingResources = await readMissingResources(callSelfClient, request, migrationId);

  return {
    ok: true,
    migrationId,
    count: addResponse.body.count,
    missingResources,
  };
};
