/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { createCompleteTierTestConfig } from '../../../configs/serverless/rules_management.complete.config';
import { LOGGING_CONFIG } from '../../../configs/constants';

export default createCompleteTierTestConfig({
  kbnTestServerArgs: [
    `--logging.loggers=${JSON.stringify(LOGGING_CONFIG)}`,
    // The last occurrence of a repeated CLI arg wins, so this repeats the flags of the base config.
    `--xpack.securitySolution.enableExperimental=${JSON.stringify([
      'endpointExceptionsMovedUnderManagement',
      'ruleChangesHistoryEnabled',
      'rulesAiSearchEnabled',
    ])}`,
  ],
  testFiles: [require.resolve('..')],
  junit: {
    reportName:
      'Rules Management - Rule Management Integration Tests - Serverless Env - Complete Tier',
  },
});
