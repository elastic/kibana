/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrConfigProviderContext } from '@kbn/test';
import { createCompleteTierTestConfig } from '../../../../configs/serverless/rules_management.complete.config';

const createConfig = createCompleteTierTestConfig({
  testFiles: [require.resolve('../../prebuilt_rules_package/install_package_from_epr')],
  junit: {
    reportName: 'Rules Management - Prebuilt Rules (Common) Integration Tests - Serverless EPR',
  },
  installMockPrebuiltRulesPackage: false,
});

export default async function (context: FtrConfigProviderContext) {
  const config = await createConfig(context);

  return {
    ...config,
    mochaOpts: {
      ...config.mochaOpts,
      timeout: 60000 * 10,
      hookTimeout: 60000 * 10,
    },
  };
}
