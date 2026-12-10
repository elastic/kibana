/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { getFindingContribution, getFindingRiskState } from '../hooks/use_ai_tools';
import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { FindingRiskBadge, getFindingEntityIds } from './finding_risk_badge';

jest.mock('../hooks/use_ai_tools', () => ({
  ...jest.requireActual('../hooks/use_ai_tools'),
  useFindingInRiskScore: jest.fn(),
}));
const { useFindingInRiskScore } = jest.requireMock('../hooks/use_ai_tools');

const finding = { ruleId: 'rule', groupHash: 'g1', stillMatches: true };
const saved = (count: number, listed = false) => ({
  limit: 10,
  inputs: Array.from({ length: count }, (_, i) => ({ id: `e${i}`, index: '.rule-events' })),
  findings: listed ? [{ ruleId: 'rule', groupHash: 'g1' }] : [],
});

describe('where a finding stands in a risk score', () => {
  it('is in the score when its rule and group are among the saved inputs, even in a full list', () => {
    expect(getFindingRiskState(finding, [saved(10, true)])).toBe('in_score');
  });

  it('is outside the saved inputs when the list is full and the finding is not in it', () => {
    expect(getFindingRiskState(finding, [saved(10)])).toBe('outside_saved_inputs');
  });

  it('is not in the score when the list has room, or there is no score', () => {
    expect(getFindingRiskState(finding, [saved(5)])).toBe('not_in_score');
    expect(getFindingRiskState(finding, [saved(0)])).toBe('not_in_score');
    expect(getFindingRiskState(finding, [])).toBe('not_in_score');
  });

  it('is never in a score once it no longer matches', () => {
    expect(getFindingRiskState({ ...finding, stillMatches: false }, [saved(10, true)])).toBe(
      'not_in_score'
    );
  });

  it('counts a finding in any entity it names: a full list on one is not a room on the other', () => {
    expect(getFindingRiskState(finding, [saved(3), saved(10)])).toBe('outside_saved_inputs');
    expect(getFindingRiskState(finding, [saved(10), saved(2, true)])).toBe('in_score');
  });
});

describe('the entity IDs a finding names', () => {
  // The store's own rule for the ID of a vendor account, run on the event the vendor sent.
  const storeId = (tool: string, email: string) =>
    euid.getEuidFromObjectForSearch(getBuiltInEntityDefinition('user'), {
      event: { kind: 'event', module: tool },
      data_stream: { dataset: tool === 'cursor' ? 'cursor.audit' : 'claude_code.events.otel' },
      user: { email },
    });

  it.each([
    ['claude_code', 'Chad.Rau@Example.ORG'],
    ['claude_code', 'avery.quinn@example.org'],
    ['cursor', 'Damaris.Parisian@Example.org'],
  ])("is the store's ID for %s and %s, in the source's spelling", (tool, email) => {
    const [id] = getFindingEntityIds({ account: email, tool });
    expect(id).toBe(storeId(tool, email));
    expect(id).toBe(`user:${email}@${tool}`);
  });

  it('names the machine as the store does, and no account for a finding with none', () => {
    expect(getFindingEntityIds({ hostId: 'h-1' })).toEqual(['host:h-1']);
  });
});

describe('what a finding contributed', () => {
  const withFigure = {
    limit: 10,
    inputs: [],
    findings: [{ ruleId: 'rule', groupHash: 'g1', contribution: 8.32 }],
  };

  it('is the saved input figure, and nothing for a finding outside the saved inputs or one that recovered', () => {
    expect(getFindingContribution(finding, [withFigure])).toBe(8.32);
    expect(getFindingContribution(finding, [saved(10)])).toBeUndefined();
    expect(
      getFindingContribution({ ...finding, stillMatches: false }, [withFigure])
    ).toBeUndefined();
  });
});

describe('FindingRiskBadge', () => {
  it.each([
    ['in_score', 'aiFindingInRiskScore', 'In latest risk score'],
    ['not_in_score', 'aiFindingNotInRiskScore', 'Not in risk score'],
    ['outside_saved_inputs', 'aiFindingOutsideSavedInputs', 'Not among the ten largest inputs'],
  ])('shows %s', (state, testId, text) => {
    useFindingInRiskScore.mockReturnValue({ data: state });
    render(<FindingRiskBadge finding={finding} />);
    expect(screen.getByTestId(testId)).toHaveTextContent(text);
  });

  it('says a finding no longer matches whatever the score holds', () => {
    useFindingInRiskScore.mockReturnValue({ data: 'in_score' });
    render(<FindingRiskBadge finding={{ ...finding, stillMatches: false }} />);
    expect(screen.getByTestId('aiFindingNoLongerMatches')).toBeInTheDocument();
  });
});
