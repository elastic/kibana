/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';

export const TASK_TYPE = 'fleet:setup';
export const TASK_TITLE = 'Fleet setup operations';
export const TASK_TIMEOUT = '10m';

export const setupTaskParamsSchema = schema.object({
  type: schema.oneOf([
    schema.literal('backportPackagePolicyInputId'),
    schema.literal('migrateComponentTemplateILMs'),
    schema.literal('upgradePackageInstallVersion'),
    schema.literal('reinstallPackagesForGlobalAssetUpdate'),
    schema.literal('backfillPolicyBaseId'),
  ]),
  // Reinstall tasks already scheduled before this cutoff was introduced can still run.
  globalAssetsChangedAt: schema.maybe(schema.number({ min: 0 })),
});

export type SetupTaskParams = TypeOf<typeof setupTaskParamsSchema>;
