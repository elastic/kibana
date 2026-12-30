/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrProviderContext } from '../ftr_provider_context';

export default function ({ loadTestFile }: FtrProviderContext) {
  describe('Fleet tasks', function () {
    loadTestFile(require.resolve('./automatic_upgrades'));
    loadTestFile(require.resolve('./version_specific_policy_assignment'));
    loadTestFile(require.resolve('./version_specific_policy_assignment_patch_variants'));
    loadTestFile(require.resolve('./version_specific_policy_assignment_orphans'));
    loadTestFile(require.resolve('./unenroll_inactive_agents'));
    loadTestFile(require.resolve('./agent_status_change'));
  });
}
