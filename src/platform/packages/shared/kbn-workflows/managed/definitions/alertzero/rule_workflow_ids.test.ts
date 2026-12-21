/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ALERTZERO_RULE_WORKFLOW_IDS } from '.';
import { ALERTZERO_RULE_COVERAGE_WORKFLOW_IDS } from './rule_coverage';
import { ALERTZERO_RULE_PREVIEW_WORKFLOW_ID } from './rule_preview';
import { ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW_ID } from './rule_stale_proposals';
import { ALERTZERO_RULE_TUNING_WORKFLOW_IDS } from './rule_tuning';

describe('ALERTZERO_RULE_WORKFLOW_IDS', () => {
  it('installs what both rule Workers share first, then every child workflow of each Worker', () => {
    expect(ALERTZERO_RULE_WORKFLOW_IDS).toEqual([
      ALERTZERO_RULE_PREVIEW_WORKFLOW_ID,
      ALERTZERO_RULE_ABORT_STALE_PROPOSALS_WORKFLOW_ID,
      ...ALERTZERO_RULE_TUNING_WORKFLOW_IDS,
      ...ALERTZERO_RULE_COVERAGE_WORKFLOW_IDS,
    ]);
  });
});
