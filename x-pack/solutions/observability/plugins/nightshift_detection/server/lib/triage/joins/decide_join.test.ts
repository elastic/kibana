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

const ACCEPTANCE_ON = withSettings({ deterministic_accept: true });

describe('decideJoin', () => {
  it('opens a new event when nothing is related, with acceptance on or off', () => {
    const expected = { decision: 'new', rule: 'no_candidates' };
    expect(decideJoin({ candidates: [] })).toEqual(expected);
    expect(decideJoin({ candidates: [], settings: ACCEPTANCE_ON })).toEqual(expected);
  });

  // The accept rules of #2075 that scoring can produce. With acceptance off, the default, each one
  // asks and names what it would have joined; with acceptance on, it joins and the lower ones wait.
  describe.each([
    ['same_entity', JOIN_DECISION_SETTINGS.accept_relations],
    ['source_wide_event', ['same_entity', 'source_wide_event']],
  ] as const)('the %s accept rule', (relation, acceptRelations) => {
    const best = candidateOf('a', relation);
    const candidates = [best, candidateOf('b', 'ki_edge')];

    it('asks the judge with acceptance off, and says which candidate would have joined', () => {
      expect(
        decideJoin({
          candidates,
          settings: withSettings({
            deterministic_accept: false,
            accept_relations: acceptRelations,
          }),
        })
      ).toEqual({
        decision: 'ask',
        rule: 'acceptance_off',
        candidates,
        omitted: 0,
        would_join: best,
      });
    });

    it('joins the best candidate with acceptance on, and ignores the lower ones', () => {
      expect(
        decideJoin({
          candidates,
          settings: withSettings({ deterministic_accept: true, accept_relations: acceptRelations }),
        })
      ).toEqual({ decision: 'join', rule: 'accepted_relation', candidate: best });
    });
  });

  it('asks about a same entity candidate with the default settings', () => {
    expect(decideJoin({ candidates: [candidateOf('a', 'same_entity')] })).toMatchObject({
      decision: 'ask',
      rule: 'acceptance_off',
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
        omitted: 0,
      });
    }
  );

  it('passes at most 3 candidates, best first, and counts the ones left out', () => {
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
      omitted: 2,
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
      omitted: 0,
    });
  });

  it.each([
    ['acceptance on', ACCEPTANCE_ON],
    ['acceptance off', withSettings({ deterministic_accept: false })],
  ])('keeps the tie rule with %s, and names no candidate that would have joined', (_, settings) => {
    const candidates = [candidateOf('a', 'same_entity'), candidateOf('b', 'same_entity')];
    expect(decideJoin({ candidates, settings })).toEqual({
      decision: 'ask',
      rule: 'tied_accept',
      candidates,
      omitted: 0,
    });
  });

  it('sends every candidate of a tie, even past max_ask_candidates, and none of the lower ones', () => {
    const tied = ['a', 'b', 'c', 'd'].map((id) => candidateOf(id, 'same_entity'));
    expect(decideJoin({ candidates: [...tied, candidateOf('e', 'ki_edge')] })).toEqual({
      decision: 'ask',
      rule: 'tied_accept',
      candidates: tied,
      omitted: 1,
    });
    expect(
      decideJoin({
        candidates: tied.slice(0, 2),
        settings: withSettings({ max_ask_candidates: 1 }),
      })
    ).toMatchObject({ rule: 'tied_accept', candidates: tied.slice(0, 2) });
  });

  describe('input it does not trust', () => {
    it('ranks an unsorted list, and keeps the best candidate of an event listed twice', () => {
      const best = candidateOf('a', 'same_entity');
      expect(
        decideJoin({
          candidates: [candidateOf('a', 'ki_edge'), candidateOf('b', 'ki_edge'), best],
          settings: ACCEPTANCE_ON,
        })
      ).toMatchObject({ decision: 'join', candidate: best });
    });

    it('passes every candidate when max_ask_candidates is Infinity', () => {
      const candidates = ['a', 'b', 'c', 'd', 'e'].map((id) => candidateOf(id, 'ki_edge'));
      expect(
        decideJoin({ candidates, settings: withSettings({ max_ask_candidates: Infinity }) })
      ).toEqual({ decision: 'ask', rule: 'uncertain', candidates, omitted: 0 });
    });

    it.each([0, -1, 0.5, NaN])('passes one candidate when max_ask_candidates is %s', (max) => {
      const candidates = [candidateOf('a', 'ki_edge'), candidateOf('b', 'same_source')];
      expect(
        decideJoin({ candidates, settings: withSettings({ max_ask_candidates: max }) })
      ).toEqual({ decision: 'ask', rule: 'uncertain', candidates: [candidates[0]], omitted: 1 });
    });

    it('does not join an accepted candidate that ranks below one that is not accepted', () => {
      const candidates = [candidateOf('a', 'ki_edge'), candidateOf('b', 'shared_dependency')];
      expect(
        decideJoin({
          candidates,
          settings: withSettings({ accept_relations: ['shared_dependency'] }),
        })
      ).toEqual({ decision: 'ask', rule: 'uncertain', candidates, omitted: 0 });
    });
  });
});
