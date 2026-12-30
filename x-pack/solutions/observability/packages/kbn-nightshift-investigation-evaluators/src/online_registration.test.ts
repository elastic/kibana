/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join, sep } from 'path';
import { getInvestigationRoundJudges } from '..';

it('registers online judges without loading offline judge modules', () => {
  const readers = {
    agentText: [],
    collectKnowledgeReads: jest.fn(),
    isEvidenceToolCall: jest.fn(),
  };
  expect(getInvestigationRoundJudges(readers)).toHaveLength(17);
  const offlineDirectory = join(__dirname, 'offline') + sep;
  expect(Object.keys(require.cache).filter((file) => file.startsWith(offlineDirectory))).toEqual(
    []
  );
});

it('selects the observed memory activity without an independent reference', () => {
  const readers = {
    agentText: [],
    collectKnowledgeReads: jest.fn(),
    isEvidenceToolCall: jest.fn(),
  };
  const judges = getInvestigationRoundJudges(readers, {
    subject: 'memory',
    reference: 'none',
  });
  expect(judges.map(({ name }) => name)).toEqual([
    'nightshift_memory_read_judge',
    'nightshift_memory_write_judge',
  ]);
});
