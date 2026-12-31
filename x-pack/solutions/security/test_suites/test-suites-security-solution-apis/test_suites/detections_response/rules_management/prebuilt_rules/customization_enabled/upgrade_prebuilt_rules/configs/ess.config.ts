/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrConfigProviderContext } from '@kbn/test';

export default async function ({ readConfigFile }: FtrConfigProviderContext) {
  const functionalConfig = await readConfigFile(
    require.resolve('../../../../configs/ess/rules_management.trial.config')
  );

  const testConfig = {
    ...functionalConfig.getAll(),
    // upgrade_single_prebuilt_rule is slow on serverless and has its own config there.
    testFiles: [require.resolve('..'), require.resolve('../upgrade_single_prebuilt_rule')],
    junit: {
      reportName: 'Rules Management - Prebuilt Rules Upgrade (Customization Enabled) - ESS Env',
    },
  };

  return testConfig;
}
