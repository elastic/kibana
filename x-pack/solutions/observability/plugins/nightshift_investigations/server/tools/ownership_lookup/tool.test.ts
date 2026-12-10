/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { setupOwnership } from '../../ownership/ownership_test_utils';
import { createOwnershipLookupTool, OWNERSHIP_LOOKUP_TOOL_ID, MAX_LOOKUP_SERVICES } from './tool';

const request = httpServerMock.createKibanaRequest();

type Data = {
  services: Array<Record<string, any>>;
  teams: Array<Record<string, any>>;
  truncated: boolean;
  note?: string;
};

const setup = async ({
  metadata,
  impact = [],
  subjects = [],
}: {
  metadata?: Record<string, unknown>;
  impact?: Array<{ id: string; name?: string }>;
  subjects?: string[];
} = {}) => {
  const { client } = setupOwnership();
  await client.upsertTeam(request, undefined, {
    name: 'Checkout',
    slack_channel: '#checkout',
    pagerduty: 'Checkout escalation',
  });
  await client.setServiceOwner(request, 'cart', 'checkout', { status: 'accepted' });
  await client.observe(request, {
    entity: 'service',
    name: 'cart',
    field: 'owner',
    value: 'Checkout',
    source: 'GitHub',
    evidence:
      'GitHub repository https://github.com/elastic/cart CODEOWNERS https://github.com/elastic/cart/blob/abc/.github/CODEOWNERS?token=secret',
    evidence_source: 'github',
    summary: 'Repository',
  });
  await client.observe(request, {
    entity: 'service',
    name: 'payments',
    field: 'owner',
    value: 'Checkout',
    source: 'GitHub',
    evidence: 'GitHub repository https://github.com/elastic/payments',
    evidence_source: 'github',
  });
  await client.observe(request, {
    entity: 'team',
    name: 'Checkout',
    field: 'pagerduty',
    value: 'Checkout escalation',
    source: 'PagerDuty',
    evidence:
      'PagerDuty escalation policy: Checkout escalation https://acme.pagerduty.com/escalation_policies/P1; schedule Primary https://acme.pagerduty.com/schedules/S1',
    evidence_source: 'pagerduty',
  });
  const get = jest.fn(async () => ({ metadata }));
  const tool = createOwnershipLookupTool({
    getOwnership: () => client,
    getConversations: async () => ({ get }),
    getAgenticInvestigations: () =>
      ({
        getSubjectsClient: () => ({
          listByConversationIds: async () =>
            subjects.map((name) => ({ snapshot: { rule_tags: [`service.name:${name}`] } })),
        }),
        getFindingsWriter: () => ({ getFindings: async () => ({ impactEntities: impact }) }),
      }) as never,
    now: () => new Date(),
  });
  const run = async (input: object = {}) => {
    const { results } = (await tool.handler(
      input as never,
      {
        request,
        runContext: {
          runId: 'r',
          stack: [{ type: 'agent', agentId: 'x', conversationId: 'c1' }],
        },
      } as never
    )) as unknown as { results: Array<{ data: Data }> };
    return results[0].data;
  };
  return { client, tool, run, get };
};

describe('the ownership lookup tool', () => {
  it('returns the owner, contacts and ordered pointers of a confirmed service', async () => {
    const { run, tool } = await setup();
    const data = await run({ services: ['Cart'] });

    expect(tool.id).toBe(OWNERSHIP_LOOKUP_TOOL_ID);
    const [cart] = data.services;
    expect(cart).toMatchObject({
      name: 'cart',
      role: 'requested',
      state: 'confirmed',
      owner_team: { name: 'Checkout', state: 'confirmed' },
      contacts: {
        slack_channel: { value: '#checkout' },
        pagerduty: { value: 'Checkout escalation', evidence_source: 'pagerduty' },
      },
    });
    expect(cart.where_to_look.map(({ kind }: { kind: string }) => kind)).toEqual(
      expect.arrayContaining(['repo', 'codeowners', 'incidents'])
    );
    expect(cart.where_to_look[0]).toMatchObject({
      kind: 'repo',
      url: 'https://github.com/elastic/cart',
      source: 'github',
    });
    expect(cart.where_to_look.map(({ url }: { url: string }) => url)).toContain(
      'https://acme.pagerduty.com/schedules/S1'
    );
  });

  it('labels a suggested-only service as unconfirmed', async () => {
    const { run } = await setup();
    const [payments] = (await run({ services: ['payments'] })).services;

    expect(payments.state).toBe('suggested');
    expect(payments.note).toContain('not confirmed');
    expect(payments.where_to_look[0].url).toBe('https://github.com/elastic/payments');
  });

  it('says there is no record and not to invent one', async () => {
    const { run } = await setup();
    const [ghost] = (await run({ services: ['ghost'] })).services;

    expect(ghost).toEqual({
      name: 'ghost',
      role: 'requested',
      state: 'not recorded',
      note: expect.stringContaining('Do not invent one'),
    });
  });

  it('defaults to the conversation: subject first, then impacted, with roles', async () => {
    const { run, get } = await setup({
      metadata: { services: ['cart', 'payments'], team: 'Checkout' },
      impact: [{ id: 'payments' }, { id: 'e1', name: 'search' }],
      subjects: ['cart'],
    });
    const data = await run();

    expect(get).toHaveBeenCalledWith('c1');
    expect(data.services.map(({ name, role }) => `${name}:${role}`)).toEqual([
      'cart:subject',
      'payments:subject',
      'search:impacted',
    ]);
    expect(data.services[2].state).toBe('not recorded');
    expect(data.teams).toEqual([expect.objectContaining({ name: 'Checkout', role: 'subject' })]);
  });

  it('reads impacted services that are only in the findings, and narrows with include', async () => {
    const { run } = await setup({
      metadata: { services: ['cart'] },
      impact: [{ id: 'payments', name: 'payments' }],
    });

    expect((await run({ include: 'impacted' })).services.map(({ name }) => name)).toEqual([
      'payments',
    ]);
    expect((await run({ include: 'subject' })).services.map(({ name }) => name)).toEqual(['cart']);
    expect((await run({})).services.map(({ role }) => role)).toEqual(['subject', 'impacted']);
  });

  it('looks up a team with its services, contacts and pointers', async () => {
    const { run } = await setup();
    const [team] = (await run({ teams: ['checkout'] })).teams;

    expect(team).toMatchObject({
      name: 'Checkout',
      role: 'requested',
      state: 'confirmed',
      contacts: { slack_channel: { value: '#checkout' } },
    });
    expect(team.services).toContain('cart');
    expect(team.where_to_look.map(({ url }: { url: string }) => url).join(' ')).toContain(
      'pagerduty.com'
    );
    expect(team.team_url).toBe('/app/nightshift/teams?team=checkout');
    expect(team.wiki_url).toBe('/app/nightshift/knowledge/wiki?teamFilter=checkout&view=explore');
  });

  it('caps the services and strips credentials from links', async () => {
    const { run } = await setup();
    const names = Array.from({ length: 30 }, (_, i) => `svc-${i}`);
    const data = await run({ services: names.slice(0, 20) });
    expect(data.services).toHaveLength(MAX_LOOKUP_SERVICES);

    const big = await setup({ metadata: { services: names } });
    const capped = await big.run();
    expect(capped.services).toHaveLength(MAX_LOOKUP_SERVICES);
    expect(capped.truncated).toBe(true);

    const json = JSON.stringify((await run({ services: ['cart'] })).services);
    expect(json).not.toContain('token=secret');
    expect(json).not.toContain('?');
  });

  it('says so when the investigation has nothing recorded and nothing was named', async () => {
    const { run } = await setup({ metadata: {} });
    expect((await run()).note).toContain('do not invent');
  });

  it('only reads', async () => {
    const { tool } = await setup();
    expect(tool.annotations?.readOnlyHint).toBe(true);
  });
});
