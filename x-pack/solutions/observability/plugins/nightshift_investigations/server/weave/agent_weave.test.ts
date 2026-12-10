/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { LearnedIn } from '../../common/learned_in';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { newContext, normalizeState } from '../ownership/ownership_state';
import {
  applyAgentWeaveProposals,
  collectAgentWeaveCandidates,
  MIN_AGENT_MERGE_SCORE,
} from './agent_weave';
import { runAgentWeave } from './agent_weave_run';
import { createAgentWeavePropose } from './agent_weave_propose';

const request = {} as KibanaRequest;
const scan: LearnedIn = { kind: 'scan', id: 'scan-agent', label: 'Agent weave · 10 Dec', at: '' };

const github = (name: string) => ({
  entity: 'service' as const,
  name,
  source: 'GitHub',
  evidence_source: 'github',
  evidence: `Repository https://github.com/elastic/${name}`,
});

const pagerDuty = (name: string) => ({
  entity: 'service' as const,
  name,
  source: 'PagerDuty',
  evidence_source: 'pagerduty',
  evidence: `Service https://acme.pagerduty.com/services/P1`,
});

describe('collectAgentWeaveCandidates', () => {
  it('lists cross-source leftovers that share a token, not same-source pairs', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('payments-checkout'));
    await client.observe(request, pagerDuty('checkout-billing'));
    await client.observe(request, github('unrelated-api'));
    // Exact weave would not link these (different normalized names).
    await client.weave(request);

    const candidates = await client.listAgentWeaveCandidates(request);
    expect(candidates.some((c) => c.kind === 'service')).toBe(true);
    expect(
      candidates.some(
        (c) =>
          c.kind === 'service' &&
          ((c.a.id === 'payments-checkout' && c.b.id === 'checkout-billing') ||
            (c.a.id === 'checkout-billing' && c.b.id === 'payments-checkout'))
      )
    ).toBe(true);
    expect(
      candidates.every(
        (c) =>
          c.a.sources.length > 0 &&
          c.b.sources.length > 0 &&
          !c.a.sources.some((source) => c.b.sources.includes(source))
      )
    ).toBe(true);
  });
});

describe('applyAgentWeaveProposals', () => {
  it('turns agent same_as proposals into Same as? suggestions', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('payments-checkout'));
    await client.observe(request, pagerDuty('checkout-billing'));
    await client.weave(request);

    const counts = await client.applyAgentWeave(
      request,
      [
        {
          kind: 'service',
          a: 'payments-checkout',
          b: 'checkout-billing',
          action: 'same_as',
          score: 0.9,
          reason: 'Same checkout domain',
        },
      ],
      { learnedIn: scan }
    );

    expect(counts.same_as_suggested).toBe(1);
    const services = await client.listServices(request);
    const holder = services.find((service) =>
      service.same_as_suggestions?.some((s) => s.id === 'checkout-billing')
    );
    expect(holder?.same_as_suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'checkout-billing',
          reason: 'Same checkout domain',
          learned_in: scan,
        }),
      ])
    );
  });

  it('skips dismissed pairs', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('payments-checkout'));
    await client.observe(request, pagerDuty('checkout-billing'));
    await client.applyAgentWeave(request, [
      {
        kind: 'service',
        a: 'payments-checkout',
        b: 'checkout-billing',
        action: 'same_as',
        score: 0.9,
        reason: 'first',
      },
    ]);
    await client.dismissSameAs(request, 'services', 'payments-checkout', 'checkout-billing');

    const again = await client.applyAgentWeave(request, [
      {
        kind: 'service',
        a: 'payments-checkout',
        b: 'checkout-billing',
        action: 'same_as',
        score: 0.99,
        reason: 'again',
      },
    ]);
    expect(again.same_as_suggested).toBe(0);
  });

  it('never auto-merges two accepted records — Same as? instead', () => {
    const state = normalizeState({
      teams: [],
      services: [
        {
          name: 'checkout-gh',
          status: 'accepted',
          source: 'github',
          aliases: [],
          history: [],
        },
        {
          name: 'checkout-pd',
          status: 'accepted',
          source: 'pagerduty',
          aliases: [],
          history: [],
        },
      ],
    });
    // Stamp systems via source fields already set.
    const counts = applyAgentWeaveProposals(state, newContext({ by: 'test', via: 'api' }), [
      {
        kind: 'service',
        a: 'checkout-gh',
        b: 'checkout-pd',
        action: 'merge',
        score: 1,
        reason: 'look alike',
      },
    ]);
    expect(counts.linked).toBe(0);
    expect(counts.same_as_suggested).toBe(1);
    expect(state.services).toHaveLength(2);
  });

  it('auto-merges high-confidence pairs when neither is accepted', () => {
    const state = normalizeState({
      teams: [],
      services: [
        {
          name: 'checkout-gh',
          status: 'suggested',
          source: 'github',
          aliases: [],
          history: [],
        },
        {
          name: 'checkout-pd',
          status: 'suggested',
          source: 'pagerduty',
          aliases: [],
          history: [],
        },
      ],
    });
    const counts = applyAgentWeaveProposals(state, newContext({ by: 'test', via: 'api' }), [
      {
        kind: 'service',
        a: 'checkout-gh',
        b: 'checkout-pd',
        action: 'merge',
        score: MIN_AGENT_MERGE_SCORE,
        reason: 'same checkout',
      },
    ]);
    expect(counts.linked).toBe(1);
    expect(state.services.map((service) => service.name)).toEqual(['checkout-gh']);
  });
});

describe('runAgentWeave', () => {
  it('applies agent proposals after listing candidates', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('payments-checkout'));
    await client.observe(request, pagerDuty('checkout-billing'));

    const counts = await runAgentWeave({
      ownership: client,
      request,
      learnedIn: scan,
      propose: async (candidates) =>
        candidates.map((candidate) => ({
          kind: candidate.kind,
          a: candidate.a.id,
          b: candidate.b.id,
          action: 'same_as' as const,
          score: 0.88,
          reason: 'fake agent',
        })),
    });

    expect(counts?.same_as_suggested).toBeGreaterThan(0);
  });

  it('does not fail the scan when the agent errors', async () => {
    const warn = jest.fn();
    const { client } = setupOwnership();
    await client.observe(request, github('payments-checkout'));
    await client.observe(request, pagerDuty('checkout-billing'));

    const counts = await runAgentWeave({
      ownership: client,
      request,
      logger: { warn, debug: jest.fn() },
      propose: async () => {
        throw new Error('model down');
      },
    });

    expect(counts).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('model down'));
  });

  it('skips when no propose function is given', async () => {
    const { client } = setupOwnership();
    const counts = await runAgentWeave({ ownership: client, request });
    expect(counts).toBeUndefined();
  });
});

describe('createAgentWeavePropose', () => {
  it('keeps only proposals that match candidates and demotes accepted–accepted merges', async () => {
    const propose = createAgentWeavePropose(async () => ({
      toolCalls: [
        {
          function: {
            arguments: {
              links: [
                {
                  kind: 'service',
                  a: 'a',
                  b: 'b',
                  action: 'merge',
                  score: 1,
                  reason: 'same',
                },
                {
                  kind: 'service',
                  a: 'invented',
                  b: 'b',
                  action: 'same_as',
                  score: 0.9,
                  reason: 'nope',
                },
              ],
            },
          },
        },
      ],
    }));

    const proposals = await propose([
      {
        kind: 'service',
        a: { id: 'a', name: 'a', sources: ['github'], status: 'accepted' },
        b: { id: 'b', name: 'b', sources: ['pagerduty'], status: 'accepted' },
      },
    ]);

    expect(proposals).toEqual([
      expect.objectContaining({ a: 'a', b: 'b', action: 'same_as', reason: 'same' }),
    ]);
  });
});

describe('collectAgentWeaveCandidates pure', () => {
  it('returns nothing when records share a source', () => {
    const state = normalizeState({
      teams: [],
      services: [
        { name: 'one', status: 'suggested', source: 'github', aliases: [], history: [] },
        { name: 'one-api', status: 'suggested', source: 'github', aliases: [], history: [] },
      ],
    });
    expect(collectAgentWeaveCandidates(state)).toEqual([]);
  });
});
