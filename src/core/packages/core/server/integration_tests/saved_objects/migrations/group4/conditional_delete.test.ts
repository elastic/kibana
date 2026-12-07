/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { startElasticsearch } from '@kbn/migrator-test-kit';
import { createConditionalDeleteMigrationTest } from '../shared_suites/conditional_delete';

describe('stateful v2 migration - conditional delete', () => {
  createConditionalDeleteMigrationTest({
    startES: startElasticsearch,
    migrationAlgorithm: 'v2',
    oldVersionAliasSurvives: false,
  });
});
