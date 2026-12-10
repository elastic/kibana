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
import { runWeave, weaveState } from './weave';

const request = {} as KibanaRequest;
const scan: LearnedIn = { kind: 'scan', id: 'scan-1', label: 'GitHub scan · 9 Dec', at: '' };

const github = (name: string, owner?: string) => ({
  entity: 'service' as const,
  name,
  source: 'GitHub',
  evidence_source: 'github',
  evidence: `Repository https://github.com/elastic/${name}`,
  ...(owner ? { field: 'owner', value: owner } : {}),
});

const pagerDuty = (name: string) => ({
  entity: 'service' as const,
  name,
  source: 'PagerDuty',
  evidence_source: 'pagerduty',
  evidence: `Service https://acme.pagerduty.com/services/P1`,
});

describe('weave: exact matches', () => {
  it('links one service found by GitHub, PagerDuty and the data, keeping every observation', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('checkout-api', 'Payments'));
    await client.observe(request, pagerDuty('Checkout API (prod)'));

    const counts = await client.weave(request, {
      learnedIn: scan,
      observedNames: ['prod-checkout-api'],
    });

    expect(counts).toMatchObject({ linked: 2, same_as_suggested: 0 });
    const services = await client.listServices(request);
    expect(services.map(({ name }) => name)).toEqual(['checkout-api']);
    const [service] = services;
    expect(service.owner).toMatchObject({ team: 'payments', status: 'suggested' });
    expect(service.aliases).toEqual(['PagerDuty: checkout api (prod)']);
    expect(service.telemetry_names).toEqual(['prod-checkout-api']);
    // The PagerDuty observation is kept with its own source, and the link says why.
    expect(service.linked_observations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'name',
          source: 'PagerDuty',
          evidence_source: 'pagerduty',
        }),
        expect.objectContaining({
          field: 'same_as',
          value: 'checkout api (prod)',
          source: 'Nightshift',
          evidence_source: 'nightshift',
          summary: 'Linked by Nightshift: names match',
          learned_in: scan,
        }),
        expect.objectContaining({ field: 'telemetry_names', value: 'prod-checkout-api' }),
      ])
    );
    expect(counts.multi_source).toBe(1);
  });

  it('links teams, moves their services and contacts, and repoints what named the old one', async () => {
    const { client } = setupOwnership();
    await client.importTeams(request, [
      {
        name: 'Platform Billing Team',
        source: 'PagerDuty',
        slack_channel: '#billing',
        services: ['invoices'],
        evidence: 'https://acme.pagerduty.com/teams/PT1',
      },
      { name: 'elastic/platform-billing', source: 'GitHub', services: ['ledger'] },
      { name: 'Ops', source: 'PagerDuty', fallback_team: 'elastic-platform-billing' },
    ]);
    await client.upsertTeam(request, 'ops', { fallback_team: 'elastic-platform-billing' });

    const counts = await client.weave(request, { learnedIn: scan });

    const teams = await client.listTeams(request);
    expect(teams.map(({ slug }) => slug).sort()).toEqual(['ops', 'platform-billing-team']);
    const kept = teams.find(({ slug }) => slug === 'platform-billing-team')!;
    expect(kept.services.map(({ name }) => name)).toEqual(['invoices', 'ledger']);
    expect(kept.aliases).toContain('GitHub: elastic/platform-billing');
    expect(kept.history[0].change).toMatch(/^linked elastic\/platform-billing/);
    expect(teams.find(({ slug }) => slug === 'ops')!.fallback_team).toBe('platform-billing-team');
    expect(counts.linked).toBe(1);
  });

  it('suggests the contacts a linked team had and the kept one lacks, with where they came from', async () => {
    const { client } = setupOwnership();
    await client.importTeams(request, [
      { name: 'Checkout Squad', source: 'Rootly' },
      {
        name: 'elastic/checkout',
        source: 'PagerDuty',
        email: 'checkout@example.com',
        evidence: 'https://acme.pagerduty.com/teams/PT2',
      },
    ]);
    // The Rootly team has more evidence, so it is kept.
    await client.observe(request, {
      entity: 'team',
      name: 'Checkout Squad',
      field: 'slack_channel',
      value: '#checkout',
      source: 'Rootly',
    });

    const counts = await client.weave(request);

    const [team] = await client.listTeams(request);
    expect(team.slug).toBe('checkout-squad');
    expect(team.suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'email',
          value: 'checkout@example.com',
          source: 'PagerDuty',
          evidence: 'Via PagerDuty — https://acme.pagerduty.com/teams/PT2',
        }),
      ])
    );
    expect(counts.owners_filled).toBe(1);
  });
});

describe('weave: accepted records', () => {
  it('links a suggested duplicate into the accepted record and never changes its values', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Checkout', slack_channel: '#co' });
    await client.importTeams(request, [
      { name: 'Checkout Team (prod)', source: 'PagerDuty', slack_channel: '#checkout-oncall' },
    ]);

    await client.weave(request);

    const [team] = await client.listTeams(request);
    expect(team).toMatchObject({ slug: 'checkout', name: 'Checkout', status: 'accepted' });
    expect(team.slack_channel).toBe('#co');
    expect(team.aliases).toContain('PagerDuty: Checkout Team (prod)');
    expect(team.suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'slack_channel', value: '#checkout-oncall' }),
      ])
    );
  });

  it('turns the duplicate service owner into a suggestion on the accepted service (gap fill)', async () => {
    const { client } = setupOwnership();
    await client.createService(request, { name: 'checkout-api' });
    await client.observe(request, github('elastic/checkout-api', 'Payments'));

    const counts = await client.weave(request);

    const [service] = await client.listServices(request);
    expect(service).toMatchObject({ name: 'checkout-api', status: 'accepted' });
    expect(service.owner).toBeUndefined();
    expect(service.suggestions).toEqual([
      expect.objectContaining({
        field: 'owner',
        value: 'Payments',
        source: 'GitHub',
        evidence: 'Via GitHub — https://github.com/elastic/elastic/checkout-api',
      }),
    ]);
    expect(counts.owners_filled).toBe(1);
  });

  it('never merges two accepted records: it asks instead', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Search' });
    await client.upsertTeam(request, undefined, { name: 'Search Team' });

    const counts = await client.weave(request);

    const teams = await client.listTeams(request);
    expect(teams).toHaveLength(2);
    const holder = teams.find(({ same_as_suggestions: s }) => s?.length)!;
    expect(holder.same_as_suggestions).toEqual([
      expect.objectContaining({ kind: 'team', score: 1, reason: expect.stringMatching(/team/) }),
    ]);
    expect(counts).toMatchObject({ linked: 0, same_as_suggested: 1 });
  });
});

describe('weave: likely matches', () => {
  it('stores a "Same as?" once, and never again after a dismissal', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('inventory'));
    await client.observe(request, pagerDuty('Inventory Gateway'));

    expect((await client.weave(request)).same_as_suggested).toBe(1);
    expect((await client.weave(request)).same_as_suggested).toBe(0);

    const services = await client.listServices(request);
    const holder = services.find(({ same_as_suggestions: s }) => s?.length)!;
    const [suggestion] = holder.same_as_suggestions!;
    expect(suggestion).toMatchObject({
      kind: 'service',
      reason: 'Same name plus "gateway", found in different sources',
      sources: [expect.any(String)],
    });

    await client.dismissSameAs(request, 'services', holder.name, suggestion.id);
    expect((await client.weave(request)).same_as_suggested).toBe(0);
    const after = await client.getService(request, holder.name);
    expect(after.same_as_suggestions).toBeUndefined();
    expect(after.dismissed_same_as).toEqual([suggestion.id]);
  });

  it('accepting merges the two and keeps who did it and when', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('inventory', 'Logistics'));
    await client.observe(request, pagerDuty('Inventory Gateway'));
    await client.weave(request);
    const holder = (await client.listServices(request)).find(
      ({ same_as_suggestions: s }) => s?.length
    )!;

    const result = await client.acceptSameAs(
      request,
      'services',
      holder.name,
      holder.same_as_suggestions![0].id
    );

    const services = await client.listServices(request);
    expect(services).toHaveLength(1);
    expect(result.kept).toBe(services[0].name);
    expect(services[0].linked_observations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'same_as', by: 'Ana', via: 'ui', source: 'Ana' }),
      ])
    );
    expect(services[0].same_as_suggestions).toBeUndefined();
  });

  it('suggests a name only seen in the data, and accepting adds it as a telemetry name', async () => {
    const { client } = setupOwnership();
    await client.observe(request, github('inventory'));

    const counts = await client.weave(request, { observedNames: ['inventory-gateway'] });
    expect(counts.same_as_suggested).toBe(1);
    const [service] = await client.listServices(request);
    expect(service.same_as_suggestions).toEqual([
      expect.objectContaining({
        id: 'inventory-gateway',
        kind: 'telemetry',
        sources: ['elasticsearch'],
      }),
    ]);

    await client.acceptSameAs(request, 'services', 'inventory', 'inventory-gateway');
    const after = await client.getService(request, 'inventory');
    expect(after.telemetry_names).toEqual(['inventory-gateway']);
    expect(after.meta?.telemetry_names?.last_set?.by).toBe('Ana');
  });
});

describe('weave: stricter rules', () => {
  const ctx = () => newContext({ by: 'Ana', via: 'ui' }, new Date('2026-12-09T00:00:00Z'));
  const pdTeam = (name: string) => ({
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name,
    status: 'suggested' as const,
    source: 'PagerDuty',
    aliases: [],
    history: [],
    services: [],
  });
  const stale = (id: string, name: string, kind: 'team' | 'service' | 'telemetry' = 'team') => ({
    id,
    name,
    kind,
    sources: ['pagerduty'],
    reason: 'One name starts with the other',
    score: 0.72,
    suggested_at: '2026-12-01T00:00:00Z',
  });

  it('suggests nothing for the teams in the screenshot', () => {
    const state = normalizeState({
      teams: ['Cloud', 'Cloud UI', 'Emergency-Cloud', 'Cloud Security Posture'].map(pdTeam),
      services: [],
    });
    expect(weaveState(state, ctx()).same_as_suggested).toBe(0);
    expect(state.teams.some((team) => team.same_as_suggestions)).toBe(false);
  });

  it('never suggests two services from one source that only hold each other', async () => {
    const { client } = setupOwnership();
    await client.observe(request, pagerDuty('Checkout'));
    await client.observe(request, pagerDuty('Checkout Gateway'));
    expect((await client.weave(request)).same_as_suggested).toBe(0);
  });

  it('drops stored suggestions the rules no longer allow, keeps dismissals, and is idempotent', () => {
    const cloud = {
      ...pdTeam('Cloud'),
      same_as_suggestions: [
        stale('cloud-ui', 'Cloud UI'),
        stale('emergency-cloud', 'Emergency-Cloud'),
      ],
      dismissed_same_as: ['cloud-security-posture'],
    };
    const search = {
      ...pdTeam('Search Indexer Order'),
      // Still passes: the same words in another order.
      same_as_suggestions: [stale('order-search-indexer', 'Order Search Indexer')],
    };
    const state = normalizeState({
      teams: [
        cloud,
        pdTeam('Cloud UI'),
        pdTeam('Emergency-Cloud'),
        pdTeam('Cloud Security Posture'),
        search,
        pdTeam('Order Search Indexer'),
      ],
      services: [
        {
          name: 'cloud',
          status: 'suggested' as const,
          source: 'PagerDuty',
          same_as_suggestions: [
            stale('cloud-delivery', 'cloud-delivery', 'service'),
            stale('cloud-api', 'cloud-api', 'telemetry'),
          ],
        },
        { name: 'cloud-delivery', status: 'suggested' as const, source: 'PagerDuty' },
      ],
    });

    const counts = weaveState(state, ctx(), { observedNames: ['cloud-api'] });

    expect(counts.same_as_dropped).toBe(4);
    const kept = state.teams.find(({ slug }) => slug === 'cloud')!;
    expect(kept.same_as_suggestions).toBeUndefined();
    expect(kept.dismissed_same_as).toEqual(['cloud-security-posture']);
    // Two suggested teams with the same words in another order are one team: merged.
    const searchTeams = state.teams.filter(({ name }) =>
      /^(Search Indexer Order|Order Search Indexer)$/.test(name)
    );
    expect(searchTeams).toHaveLength(1);
    expect(searchTeams[0].aliases.join(' ')).toMatch(/Search Indexer Order|Order Search Indexer/);
    expect(
      state.services.find(({ name }) => name === 'cloud')!.same_as_suggestions
    ).toBeUndefined();

    const before = JSON.stringify(state);
    const again = weaveState(state, ctx(), { observedNames: ['cloud-api'] });
    expect(again.same_as_dropped ?? 0).toBe(0);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('weave: idempotence and later scans', () => {
  it('changes nothing the second time', async () => {
    const { client, store } = setupOwnership();
    await client.observe(request, github('checkout-api', 'Payments'));
    await client.observe(request, pagerDuty('Checkout API (prod)'));
    await client.importTeams(request, [
      { name: 'Platform Billing Team', source: 'PagerDuty' },
      { name: 'elastic/platform-billing', source: 'GitHub' },
    ]);
    await client.observe(request, github('inventory'));
    await client.observe(request, pagerDuty('Inventory Gateway'));
    await client.weave(request, { learnedIn: scan, observedNames: ['prod-checkout-api'] });
    const writes = store.calls.write;

    const again = await client.weave(request, {
      learnedIn: scan,
      observedNames: ['prod-checkout-api'],
    });

    expect(store.calls.write).toBe(writes);
    expect(again).toMatchObject({ linked: 0, same_as_suggested: 0, owners_filled: 0 });
  });

  it('a source seeing the old name again adds to the linked record', async () => {
    const { client } = setupOwnership();
    await client.observe(request, pagerDuty('Checkout API (prod)'));
    await client.observe(request, github('checkout-api'));
    await client.weave(request);
    const [kept] = await client.listServices(request);

    await client.observe(
      request,
      github(kept.name === 'checkout-api' ? 'checkout api (prod)' : 'checkout-api', 'Payments')
    );

    const services = await client.listServices(request);
    expect(services).toHaveLength(1);
    expect(services[0].owner?.name).toBe('Payments');
  });
});

describe('weave: scale', () => {
  it('weaves 1,500 services and 300 teams in well under the time limit, then is a no-op', () => {
    const words = ['checkout', 'payments', 'billing', 'search', 'gateway', 'orders', 'catalog'];
    const teams = Array.from({ length: 300 }, (_, i) => ({
      slug: `${words[i % words.length]}-crew-${i}`,
      name: `${words[i % words.length]}-crew-${i}`,
      status: 'suggested' as const,
      source: i % 2 ? 'PagerDuty' : 'Rootly',
      aliases: [],
      history: [],
      services: Array.from({ length: 4 }, (__, j) => ({
        name: `${words[(i + j) % words.length]}-${i}-${j}`,
        status: 'suggested' as const,
        source: 'PagerDuty',
      })),
    }));
    // Every tenth team again, as GitHub would name it.
    teams.push(
      ...teams
        .filter((_, i) => i % 10 === 0)
        .map((team) => ({
          ...team,
          slug: `elastic-${team.slug}`,
          name: `elastic/${team.name}`,
          source: 'GitHub',
          services: [],
        }))
    );
    const services = Array.from({ length: 300 }, (_, i) => ({
      name: i % 3 === 0 ? `elastic/${words[i % words.length]}-${i}-0` : `repo-${i}`,
      status: 'suggested' as const,
      source: 'GitHub',
    }));
    const state = normalizeState({ teams, services });
    const ctx = newContext({ by: 'Ana', via: 'ui' }, new Date('2026-12-09T00:00:00Z'));

    const started = Date.now();
    const counts = weaveState(state, ctx, { observedNames: ['prod-repo-1', 'repo-2-staging'] });
    expect(Date.now() - started).toBeLessThan(10000);
    expect(counts.linked).toBeGreaterThan(50);
    expect(state.teams).toHaveLength(300);

    const before = JSON.stringify(state);
    const again = weaveState(state, ctx, { observedNames: ['prod-repo-1', 'repo-2-staging'] });
    expect(again).toMatchObject({ linked: 0, same_as_suggested: 0, owners_filled: 0 });
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('runWeave', () => {
  it('logs and swallows an error', async () => {
    const warn = jest.fn();
    const result = await runWeave({
      ownership: { weave: jest.fn().mockRejectedValue(new Error('boom')) },
      request,
      logger: { warn, debug: jest.fn() },
    });
    expect(result).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('gives up after its time limit', async () => {
    const result = await runWeave({
      ownership: { weave: () => new Promise(() => {}) },
      request,
      timeoutMs: 10,
    });
    expect(result).toBeUndefined();
  });

  it('goes on without the names in the data when they cannot be read', async () => {
    const weave = jest.fn().mockResolvedValue({ linked: 0 });
    await runWeave({
      ownership: { weave },
      request,
      getObservedNames: () => Promise.reject(new Error('no data')),
    });
    expect(weave).toHaveBeenCalledWith(request, { learnedIn: undefined });
  });
});
