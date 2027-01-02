/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readProposal } from './proposal_reading';
import type { RuleTuningProposal } from './workflow_task';

const exception: RuleTuningProposal = {
  change_type: 'exception',
  exception_name: 'n',
  exception_entries: [{ field: 'host.name', operator: 'is', value: 'a' }],
};

describe('readProposal', () => {
  it('reads the exception of an exception-branch review', () => {
    expect(readProposal(exception, 'fixture-1')).toEqual({
      measured: true,
      expected: {
        name: 'n',
        entries: [{ field: 'host.name', type: 'match', operator: 'included', value: 'a' }],
      },
    });
  });

  it.each<[string, RuleTuningProposal, string]>([
    ['another branch', { ...exception, change_type: 'query' }, 'change_type=query'],
    ['no entries', { ...exception, exception_entries: [] }, 'change_type=exception'],
    ['no name', { ...exception, exception_name: undefined }, 'change_type=exception'],
  ])('reports %s as unmeasured, naming the change type and fixture', (_, proposal, changeType) => {
    const reading = readProposal(proposal, 'fp-host-exception');

    expect(reading.measured).toBe(false);
    expect(reading.measured ? '' : reading.reason).toContain(changeType);
    expect(reading.measured ? '' : reading.reason).toContain('fp-host-exception');
    expect(reading.measured ? '' : reading.reason).toContain('measured nothing');
  });
});
