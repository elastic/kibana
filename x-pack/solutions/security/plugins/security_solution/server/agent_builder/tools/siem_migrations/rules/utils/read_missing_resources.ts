/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import { SIEM_RULE_MIGRATION_RESOURCES_MISSING_PATH } from '../../../../../../common/siem_migrations/constants';
import type { GetRuleMigrationResourcesMissingResponse } from '../../../../../../common/siem_migrations/model/api/rules/rule_migration.gen';
import type { SelfClient } from '../../../../../common/self_client/self_client';

export const withMigrationId = (path: string, migrationId: string): string =>
  path.replace('{migration_id}', encodeURIComponent(migrationId));

/** Advisory read. `undefined` means "unknown" (the read failed), never "nothing missing". */
export const readMissingResources = async (
  callSelfClient: SelfClient,
  request: KibanaRequest,
  migrationId: string
): Promise<GetRuleMigrationResourcesMissingResponse | undefined> => {
  const res = await callSelfClient<GetRuleMigrationResourcesMissingResponse>(
    request,
    withMigrationId(SIEM_RULE_MIGRATION_RESOURCES_MISSING_PATH, migrationId),
    { method: 'GET' }
  );
  return res.ok ? res.body ?? [] : undefined;
};
