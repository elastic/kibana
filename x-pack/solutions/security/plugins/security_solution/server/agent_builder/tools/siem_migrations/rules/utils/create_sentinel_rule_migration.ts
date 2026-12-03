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
  SIEM_RULE_MIGRATION_SENTINEL_RULES_PATH,
  SIEM_RULE_MIGRATION_RESOURCES_MISSING_PATH,
} from '../../../../../../common/siem_migrations/constants';
import type {
  CreateRuleMigrationResponse,
  CreateSentinelRuleMigrationRulesRequestBody,
  GetRuleMigrationResourcesMissingResponse,
} from '../../../../../../common/siem_migrations/model/api/rules/rule_migration.gen';
import type { SelfClient, SelfClientResponse } from '../../../../../common/self_client/self_client';

// Server-side copy of the UI's `EMPTY_RULES_ERROR`
// (public/siem_migrations/rules/service/translations.ts). That module lives in `public/` and
// cannot be imported server-side, so the wording is duplicated here — keep them in sync.
const EMPTY_RULES_ERROR_MESSAGE = 'Can not create a migration without rules';

/**
 * Response body of `POST .../{migration_id}/sentinel/rules` — the route returns
 * `{ message, count }` (rules/api/rules/sentinel/create.ts); only `count` is consumed here.
 */
interface AddSentinelRulesResponse {
  count: number;
}

export type CreateSentinelRuleMigrationResult =
  | {
      ok: true;
      migrationId: string;
      count: number;
      missingResources: GetRuleMigrationResourcesMissingResponse;
    }
  | { ok: false; response: SelfClientResponse & { ok: false } };

const withMigrationId = (path: string, migrationId: string): string =>
  path.replace('{migration_id}', encodeURIComponent(migrationId));

/**
 * Replays the browser's Sentinel rule-migration creation flow
 * (`RuleMigrationsService.createRuleMigration` for vendor SENTINEL) against the same internal
 * routes, via the self-client: `PUT SIEM_RULE_MIGRATIONS_PATH { name }`, then a single
 * `POST SIEM_RULE_MIGRATION_SENTINEL_RULES_PATH { resources }`, then — mirroring the client's
 * post-create refresh — a `GET` of the missing resources for the skill's watchlist report.
 *
 * Going through the internal routes (rather than the rules client directly) keeps route authz,
 * validation, the `SentinelRulesParser` / `RuleResourceIdentifier` processing and the audit
 * logging exactly as they are. Browser-only telemetry (`reportSetupMigrationCreated`) is not
 * replicated.
 *
 * @throws `Error` with the client's `EMPTY_RULES_ERROR` wording when `resources` is empty —
 * before any route is called, same as the client.
 *
 * Route failures return `{ ok: false, response }`. When the migration was already created, a
 * best-effort rollback `DELETE` runs first (same as the client's catch block); the add-rules
 * error is returned even when the rollback fails.
 */
export const createSentinelRuleMigration = async ({
  callSelfClient,
  request,
  name,
  resources,
}: {
  callSelfClient: SelfClient;
  request: KibanaRequest;
  name: string;
  resources: CreateSentinelRuleMigrationRulesRequestBody['resources'];
}): Promise<CreateSentinelRuleMigrationResult> => {
  if (!resources.length) {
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

  const addResponse = await callSelfClient<AddSentinelRulesResponse>(
    request,
    withMigrationId(SIEM_RULE_MIGRATION_SENTINEL_RULES_PATH, migrationId),
    { method: 'POST', body: { resources } }
  );
  if (!addResponse.ok) {
    // Best-effort rollback of the half-created migration, mirroring the client's
    // `api.deleteMigration({ migrationId }).catch(() => {})`.
    await callSelfClient(request, withMigrationId(SIEM_RULE_MIGRATION_PATH, migrationId), {
      method: 'DELETE',
    }).catch(() => {});
    return { ok: false, response: addResponse };
  }

  // Advisory read for the skill's watchlist report. The migration is fully created at this
  // point, so a failure here must not roll it back — missing resources can be re-listed later
  // via the get_missing_rule_migration_resources tool.
  const missingResponse = await callSelfClient<GetRuleMigrationResourcesMissingResponse>(
    request,
    withMigrationId(SIEM_RULE_MIGRATION_RESOURCES_MISSING_PATH, migrationId),
    { method: 'GET' }
  );

  return {
    ok: true,
    migrationId,
    count: addResponse.body.count,
    missingResources: missingResponse.ok ? missingResponse.body ?? [] : [],
  };
};
