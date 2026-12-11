/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInvestigationRoundJudges, getOfflineDatasetJudges } from './registry';

it('selects judges for the reference a caller has', async () => {
  const readers = {
    agentText: [],
    collectKnowledgeReads: jest.fn(),
    isEvidenceToolCall: jest.fn(),
  };
  const golden = await getOfflineDatasetJudges(jest.fn(), {
    reference: 'golden',
  });
  const withoutGolden = await getOfflineDatasetJudges(jest.fn(), {
    reference: 'none',
  });
  const live = getInvestigationRoundJudges(readers);
  const noReference = getInvestigationRoundJudges(readers, {
    reference: 'none',
  });
  const withRecovery = getInvestigationRoundJudges(readers, {
    reference: 'alert_outcome',
  });
  expect(golden.map(({ name }) => name).sort()).toEqual(['goal_pass', 'rca_cause_completeness']);
  const goldenNames = new Set(golden.map(({ name }) => name));
  expect(withoutGolden.some(({ name }) => goldenNames.has(name))).toBe(false);
  expect(live.some(({ name }) => goldenNames.has(name))).toBe(false);
  const accuracy = 'nightshift_alert_outcome_rca_accuracy';
  expect(withRecovery.some(({ name }) => name === accuracy)).toBe(true);
  expect(noReference.some(({ name }) => name === accuracy)).toBe(false);
});
