/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTestConfig } from '../common/config';

// Private cases (technical preview) with the flag on and a license below Enterprise: setting
// `private: true` is forbidden.
export default createTestConfig('security_and_spaces', {
  license: 'basic',
  ssl: true,
  testFiles: [require.resolve('./tests/private_cases/basic')],
  publicBaseUrl: true,
  kbnServerArgs: ['--xpack.cases.privateCases.enabled=true'],
});
