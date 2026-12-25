/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTestConfig } from '../common/config';

export default createTestConfig('security_and_spaces', {
  license: 'trial',
  ssl: true,
  publicBaseUrl: true,
  testFiles: [
    require.resolve('./tests/trial/internal/observables_type_writes'),
    require.resolve('./tests/trial/internal/get_observables_workflow_step'),
    require.resolve('./tests/trial/internal/get_all_observables_workflow_step'),
    require.resolve('./tests/trial/internal/bulk_delete_observables_workflow_step'),
  ],
  kbnServerArgs: ['--xpack.cases.observablesTypeWrites.enabled=true'],
});
