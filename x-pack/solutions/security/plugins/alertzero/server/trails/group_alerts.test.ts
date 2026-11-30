/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailAlertInput } from './group_alerts';
import { groupAlerts, parseAlertTags } from './group_alerts';

const falsePositive = (
  id: string,
  confidenceScore: number,
  tags: string[] = ['az:false_positive']
): TrailAlertInput => ({
  id,
  tags,
  verdict: { classification: 'false_positive', confidenceScore },
});

describe('parseAlertTags', () => {
  it('reads verdict, flags, investigation and proposal tags', () => {
    expect(
      parseAlertTags([
        'az:inconclusive',
        'az:model_fp',
        'az:triage_pending',
        'az:triage_failed',
        'az:triage_investigation:conv-1',
        'az:proposal:prop-1',
      ])
    ).toEqual({
      verdictTag: 'inconclusive',
      modelFp: true,
      failed: true,
      pending: true,
      investigationIds: ['conv-1'],
      proposalIds: ['prop-1'],
    });
  });

  it('ignores unknown az: tags and non-az tags', () => {
    expect(
      parseAlertTags([
        'az:something_else',
        'az:triage_exec:exec-1',
        'az:triage_strict_key:abc',
        'az:proposal:',
        'security',
        'false_positive',
        'proposal:prop-1',
      ])
    ).toEqual({
      verdictTag: undefined,
      modelFp: false,
      failed: false,
      pending: false,
      investigationIds: [],
      proposalIds: [],
    });
  });

  it('keeps proposal and investigation ids in tag order', () => {
    const { proposalIds, investigationIds } = parseAlertTags([
      'az:proposal:a',
      'az:triage_investigation:x',
      'az:proposal:b',
      'az:triage_investigation:y',
    ]);
    expect(proposalIds).toEqual(['a', 'b']);
    expect(investigationIds).toEqual(['x', 'y']);
  });
});

describe('groupAlerts', () => {
  it('groups alerts with the same verdict, decision, investigation and proposal into one group', () => {
    const tags = ['az:false_positive', 'az:triage_investigation:conv-1', 'az:proposal:prop-1'];
    const groups = groupAlerts(
      [
        falsePositive('a1', 0.9, tags),
        falsePositive('a2', 0.95, tags),
        falsePositive('a3', 0.88, tags),
      ],
      { confidenceFloor: 0.85, ownProposalIds: new Set(['prop-1']) }
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].alerts.map(({ id }) => id)).toEqual(['a1', 'a2', 'a3']);
    expect(groups[0]).toMatchObject({
      verdict: 'false_positive',
      decision: 'proposal_candidate',
      investigationId: 'conv-1',
      proposalId: 'prop-1',
      earlierAttempts: 0,
    });
  });

  it('splits alerts that differ in proposal or decision into separate groups', () => {
    const groups = groupAlerts(
      [
        falsePositive('a1', 0.9, ['az:false_positive', 'az:proposal:p1']),
        falsePositive('a2', 0.9, ['az:false_positive', 'az:proposal:p2']),
        falsePositive('a3', 0.5, ['az:inconclusive', 'az:model_fp', 'az:proposal:p1']),
      ],
      { confidenceFloor: 0.85, ownProposalIds: new Set() }
    );

    expect(groups.map(({ decision, proposalId }) => [decision, proposalId])).toEqual([
      ['proposal_candidate', 'p1'],
      ['proposal_candidate', 'p2'],
      ['below_floor', 'p1'],
    ]);
    expect(new Set(groups.map(({ key }) => key)).size).toBe(3);
  });

  it('a false positive at 0.9 with floor 0.85 is a proposal candidate', () => {
    const [group] = groupAlerts([falsePositive('a1', 0.9)], { confidenceFloor: 0.85 });
    expect(group.verdict).toBe('false_positive');
    expect(group.decision).toBe('proposal_candidate');
  });

  it('at 0.57 with floor 0.85 is below_floor', () => {
    const [group] = groupAlerts([falsePositive('a1', 0.57, ['az:inconclusive', 'az:model_fp'])], {
      confidenceFloor: 0.85,
    });
    expect(group.verdict).toBe('false_positive');
    expect(group.decision).toBe('below_floor');
    expect(group.mode).toBeUndefined();
  });

  it('at exactly the floor is a candidate', () => {
    const [group] = groupAlerts([falsePositive('a1', 0.85)], { confidenceFloor: 0.85 });
    expect(group.decision).toBe('proposal_candidate');
  });

  it('derives below_floor from the tags alone when the step output is absent', () => {
    const [group] = groupAlerts([{ id: 'a1', tags: ['az:inconclusive', 'az:model_fp'] }], {
      confidenceFloor: 0.85,
    });
    expect(group.verdict).toBe('inconclusive');
    expect(group.decision).toBe('below_floor');
  });

  it('takes the verdict from the step output over the tag', () => {
    const [group] = groupAlerts(
      [
        {
          id: 'a1',
          tags: ['az:inconclusive'],
          verdict: { classification: 'true_positive', confidenceScore: 0.99 },
        },
      ],
      {}
    );
    expect(group.verdict).toBe('true_positive');
  });

  it('true positive and inconclusive are not_a_false_positive', () => {
    const groups = groupAlerts(
      [
        { id: 'a1', tags: ['az:true_positive'] },
        { id: 'a2', tags: ['az:inconclusive'] },
        {
          id: 'a3',
          tags: [],
          verdict: { classification: 'true_positive', confidenceScore: 0.99 },
        },
      ],
      { confidenceFloor: 0.85 }
    );

    expect(groups.map(({ verdict, decision }) => [verdict, decision])).toEqual([
      ['true_positive', 'not_a_false_positive'],
      ['inconclusive', 'not_a_false_positive'],
    ]);
    expect(groups[0].alerts.map(({ id }) => id)).toEqual(['a1', 'a3']);
    expect(groups.every(({ mode }) => mode === undefined)).toBe(true);
  });

  it('marks join when the proposal id is not an own proposal and mint when it is', () => {
    const own = falsePositive('own', 0.9, ['az:false_positive', 'az:proposal:mine']);
    const joined = falsePositive('joined', 0.9, ['az:false_positive', 'az:proposal:theirs']);

    const groups = groupAlerts([own, joined], {
      confidenceFloor: 0.85,
      ownProposalIds: new Set(['mine']),
    });

    expect(groups.map(({ proposalId, mode }) => [proposalId, mode])).toEqual([
      ['mine', 'mint'],
      ['theirs', 'join'],
    ]);
  });

  it('leaves mode unset when ownership is unknown or there is no proposal id', () => {
    const [withProposal, withoutProposal] = groupAlerts(
      [falsePositive('a1', 0.9, ['az:false_positive', 'az:proposal:p1']), falsePositive('a2', 0.9)],
      { confidenceFloor: 0.85 }
    );
    expect(withProposal.mode).toBeUndefined();
    expect(withoutProposal.mode).toBeUndefined();

    const [noProposalWithOwn] = groupAlerts([falsePositive('a3', 0.9)], {
      confidenceFloor: 0.85,
      ownProposalIds: new Set(['p1']),
    });
    expect(noProposalWithOwn.mode).toBeUndefined();
  });

  it('an alert tagged az:triage_failed has verdict no_verdict and decision failed', () => {
    const groups = groupAlerts(
      [
        { id: 'a1', tags: ['az:triage_failed'] },
        { id: 'a2', tags: ['az:triage_failed', 'az:true_positive'] },
        { id: 'a3', tags: [] },
      ],
      { confidenceFloor: 0.85 }
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ verdict: 'no_verdict', decision: 'failed' });
    expect(groups[0].alerts.map(({ id }) => id)).toEqual(['a1', 'a2', 'a3']);
    expect(groups[0].mode).toBeUndefined();
  });

  it('uses the last of several az:proposal tags and reports earlierAttempts', () => {
    const [group] = groupAlerts(
      [
        {
          id: 'a1',
          tags: [
            'az:false_positive',
            'az:proposal:first',
            'az:triage_investigation:conv-1',
            'az:proposal:second',
            'az:triage_investigation:conv-2',
            'az:proposal:third',
          ],
        },
      ],
      { confidenceFloor: 0.85, ownProposalIds: new Set(['third']) }
    );

    expect(group.proposalId).toBe('third');
    expect(group.investigationId).toBe('conv-2');
    expect(group.earlierAttempts).toBe(2);
    expect(group.mode).toBe('mint');
  });

  it('counts earlier investigations when they outnumber earlier proposals', () => {
    const [group] = groupAlerts(
      [
        {
          id: 'a1',
          tags: [
            'az:true_positive',
            'az:triage_investigation:conv-1',
            'az:triage_investigation:conv-2',
            'az:triage_investigation:conv-3',
          ],
        },
      ],
      {}
    );
    expect(group.investigationId).toBe('conv-3');
    expect(group.earlierAttempts).toBe(2);
  });

  it('keeps the largest earlierAttempts among the alerts of a group', () => {
    const [group] = groupAlerts(
      [
        { id: 'a1', tags: ['az:true_positive', 'az:triage_investigation:conv-2'] },
        {
          id: 'a2',
          tags: [
            'az:true_positive',
            'az:triage_investigation:conv-1',
            'az:triage_investigation:conv-2',
          ],
        },
      ],
      {}
    );
    expect(group.alerts).toHaveLength(2);
    expect(group.earlierAttempts).toBe(1);
  });

  it('without a floor, a false positive is a proposal_candidate only if it has an az:proposal tag', () => {
    const groups = groupAlerts(
      [
        { id: 'with', tags: ['az:false_positive', 'az:proposal:p1'] },
        { id: 'without', tags: ['az:false_positive'] },
        falsePositive('scored-without', 0.99),
      ],
      {}
    );

    expect(groups.map(({ decision, alerts }) => [decision, alerts.map(({ id }) => id)])).toEqual([
      ['proposal_candidate', ['with']],
      ['below_floor', ['without', 'scored-without']],
    ]);
  });

  it('with a floor but no confidence, a false positive follows its az:proposal tag', () => {
    const groups = groupAlerts(
      [
        { id: 'with', tags: ['az:false_positive', 'az:proposal:p1'] },
        { id: 'without', tags: ['az:false_positive'] },
      ],
      { confidenceFloor: 0.85 }
    );
    expect(groups.map(({ decision }) => decision)).toEqual(['proposal_candidate', 'below_floor']);
  });

  it('keeps first-seen order of groups and returns no groups for no alerts', () => {
    expect(groupAlerts([], {})).toEqual([]);
    const groups = groupAlerts(
      [
        { id: 'a1', tags: ['az:inconclusive'] },
        { id: 'a2', tags: ['az:true_positive'] },
        { id: 'a3', tags: ['az:inconclusive'] },
      ],
      {}
    );
    expect(groups.map(({ verdict }) => verdict)).toEqual(['inconclusive', 'true_positive']);
  });

  it('falls back to the tag when the step output classification is not a known verdict', () => {
    const [group] = groupAlerts(
      [{ id: 'a1', tags: ['az:true_positive'], verdict: { classification: 'maybe' } }],
      {}
    );
    expect(group.verdict).toBe('true_positive');
  });
});
