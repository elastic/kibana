/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrProviderContext } from '../../../../../../ftr_provider_context';

export default function ({ loadTestFile }: FtrProviderContext) {
  describe('ESQL execution logic API', function () {
    loadTestFile(require.resolve('./esql'));
    loadTestFile(require.resolve('./esql_suppression'));
    loadTestFile(require.resolve('./esql_metrics'));
    loadTestFile(require.resolve('./esql_eql_command'));
    loadTestFile(require.resolve('./esql_eql_command_suppression'));
  });
}
