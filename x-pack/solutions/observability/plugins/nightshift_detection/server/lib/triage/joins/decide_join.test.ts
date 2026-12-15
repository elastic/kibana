/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinCandidate, JoinRelation } from '../../../../common/join_candidates';
import type { JoinDecisionSettings } from '../../../../common/join_decision';
import { JOIN_DECISION_SETTINGS, JOIN_RELATION_SCORE } from './constants';
import { decideJoin } from './decide_join';

const candidateOf = (eventId: string, relation: JoinRelation): JoinCandidate => ({
  event_id: eventId,
  relation,
  via: 'via',
  minutes_apart: 0,
  score: JOIN_RELATION_SCORE[relation],
  reasons: [],
});

const withSettings = (overrides: Partial<JoinDecisionSettings>): JoinDecisionSettings => ({
  ...JOIN_DECISION_SETTINGS,
  ...overrides,
});

describe('decideJoin', () => {
  it('opens a new event when nothing is related, even with acceptance off', () => {
    const expected = { decision: 'new', rule: 'no_candidates' };
    expect(decideJoin({ candidates: [] })).toEqual(expected);
    expect(
      decideJoin({ candidates: [], settings: withSettings({ deterministic_accept: false }) })
    ).toEqual(expected);
  });

  it('joins the best candidate when its relation is accepted, and ignores the lower ones', () => {
    const best = candidateOf('a', 'same_entity');
    expect(decideJoin({ candidates: [best, candidateOf('b', 'ki_edge')] })).toEqual({
      decision: 'join',
      rule: 'accepted_relation',
      candidate: best,
    });
  });

  it.each([
    'source_wide_event',
    'ki_edge',
    'shared_node',
    'shared_dependency',
    'same_source',
  ] as const)(
    'asks the judge about a %s candidate, which is not accepted by default',
    (relation) => {
      const candidates = [candidateOf('a', relation)];
      expect(decideJoin({ candidates })).toEqual({
        decision: 'ask',
        rule: 'uncertain',
        candidates,
      });
    }
  );

  it('joins a source_wide_event candidate once it is accepted', () => {
    const best = candidateOf('a', 'source_wide_event');
    expect(
      decideJoin({
        candidates: [best],
        settings: withSettings({ accept_relations: ['same_entity', 'source_wide_event'] }),
      })
    ).toMatchObject({ decision: 'join', candidate: best });
  });

  it('passes at most 3 candidates, best first', () => {
    const candidates = [
      candidateOf('a', 'ki_edge'),
      candidateOf('b', 'ki_edge'),
      candidateOf('c', 'shared_dependency'),
      candidateOf('d', 'shared_dependency'),
      candidateOf('e', 'same_source'),
    ];
    expect(decideJoin({ candidates })).toEqual({
      decision: 'ask',
      rule: 'uncertain',
      candidates: candidates.slice(0, 3),
    });
  });

  it('asks about every candidate tied at the top accepted rank instead of picking one', () => {
    const candidates = [
      candidateOf('a', 'same_entity'),
      candidateOf('b', 'same_entity'),
      candidateOf('c', 'ki_edge'),
    ];
    expect(decideJoin({ candidates })).toEqual({
      decision: 'ask',
      rule: 'tied_accept',
      candidates,
    });
  });

  it('asks with acceptance off, and says which candidate would have joined', () => {
    const best = candidateOf('a', 'same_entity');
    const candidates = [best, candidateOf('b', 'ki_edge')];
    expect(
      decideJoin({ candidates, settings: withSettings({ deterministic_accept: false }) })
    ).toEqual({ decision: 'ask', rule: 'acceptance_off', candidates, would_join: best });
  });

  describe('input it does not trust', () => {
    it('ranks an unsorted list, and keeps the best candidate of an event listed twice', () => {
      const best = candidateOf('a', 'same_entity');
      expect(
        decideJoin({ candidates: [candidateOf('a', 'ki_edge'), candidateOf('b', 'ki_edge'), best] })
      ).toMatchObject({ decision: 'join', candidate: best });
    });

    it.each([0, -1, 0.5, NaN])('passes one candidate when max_ask_candidates is %s', (max) => {
      const candidates = [candidateOf('a', 'ki_edge'), candidateOf('b', 'same_source')];
      expect(
        decideJoin({ candidates, settings: withSettings({ max_ask_candidates: max }) })
      ).toEqual({ decision: 'ask', rule: 'uncertain', candidates: [candidates[0]] });
    });

    it('does not join an accepted candidate that ranks below one that is not accepted', () => {
      const candidates = [candidateOf('a', 'ki_edge'), candidateOf('b', 'shared_dependency')];
      expect(
        decideJoin({
          candidates,
          settings: withSettings({ accept_relations: ['shared_dependency'] }),
        })
      ).toEqual({ decision: 'ask', rule: 'uncertain', candidates });
    });
  });
});
