/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { NIGHTSHIFT_ASSISTANT_AGENT_ID, NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../../common';
import { setupOwnership } from '../../ownership/ownership_test_utils';
import { createOwnershipReportTool, OWNERSHIP_REPORT_TOOL_ID } from './tool';

const request = httpServerMock.createKibanaRequest();

interface Run {
  results: Array<{ type: string; data?: unknown }>;
}
const run = async (tool: ReturnType<typeof createOwnershipReportTool>, input: object) =>
  (await tool.handler(input as never, { request } as never)) as unknown as Run;

describe('the ownership report tool', () => {
  it('reports an observation, which becomes a suggestion and never an accepted change', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Checkout', slack_channel: '#a' });
    const tool = createOwnershipReportTool({ getOwnership: () => client });

    const { results } = await run(tool, {
      entity: 'team',
      name: 'Checkout',
      field: 'slack_channel',
      value: '#b',
      evidence: 'Escalation on 8 Dec used this channel',
      evidence_source: 'slack',
      url: 'https://elastic.slack.com/archives/C1/p1',
    });

    expect(tool.id).toBe(OWNERSHIP_REPORT_TOOL_ID);
    expect(results[0]).toMatchObject({ data: { status: 'suggested' } });
    const team = await client.getTeam(request, 'checkout');
    expect(team.slack_channel).toBe('#a');
    expect(team.suggestions).toEqual([
      expect.objectContaining({
        value: '#b',
        source: 'nightshift-agent',
        evidence: 'Escalation on 8 Dec used this channel',
        evidence_source: 'slack',
        url: 'https://elastic.slack.com/archives/C1/p1',
      }),
    ]);
  });

  it('only calls the observations service: it has no way to accept, dismiss or edit', async () => {
    const observe = jest.fn().mockResolvedValue({ status: 'unchanged' });
    const ownership = new Proxy(
      { observe },
      {
        get: (target, key) => {
          if (key in target) {
            return target[key as 'observe'];
          }
          throw new Error(`the tool called ${String(key)}`);
        },
      }
    );
    const tool = createOwnershipReportTool({ getOwnership: () => ownership as never });

    await tool.handler({ entity: 'service', name: 'api', evidence_source: 'slack' }, {
      request,
    } as never);

    expect(observe).toHaveBeenCalledTimes(1);
  });

  it('keeps the link on the suggestion, and reports nothing without a system', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });
    const missing = await run(tool, { entity: 'team', name: 'Checkout' });
    expect(JSON.stringify(missing.results[0])).toContain('evidence_source is required');
    expect(await client.listTeams(request)).toEqual([]);
  });

  it('records the calling conversation as Learned in: an investigation, or else a chat', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });
    const contextOf = (agentId: string, conversationId: string) =>
      ({
        request,
        runContext: {
          runId: 'r',
          stack: [
            { type: 'agent', agentId, conversationId },
            { type: 'tool', toolId: tool.id },
          ],
        },
      }) as never;

    await tool.handler(
      { entity: 'service', name: 'cart', evidence_source: 'slack' },
      contextOf(NIGHTSHIFT_INVESTIGATION_AGENT_ID, 'conv-inv')
    );
    await tool.handler(
      { entity: 'team', name: 'Payments', evidence_source: 'slack' },
      contextOf(NIGHTSHIFT_ASSISTANT_AGENT_ID, 'conv-chat')
    );

    const cart = await client.getService(request, 'cart');
    expect(cart.learned_in).toMatchObject({ kind: 'investigation', id: 'conv-inv' });
    expect(cart.learned_in_changes).toEqual([
      expect.objectContaining({ kind: 'investigation', id: 'conv-inv', change: 'created' }),
    ]);
    expect((await client.getTeam(request, 'payments')).learned_in).toMatchObject({
      kind: 'chat',
      id: 'conv-chat',
      label: 'Chat',
    });
  });

  it('turns an error into an error result, and says so when teams are not available', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });

    const bad = await run(tool, { entity: 'team', name: 'Checkout', field: 'owner', value: 'x' });
    const none = await run(createOwnershipReportTool({ getOwnership: () => undefined }), {
      entity: 'team',
      name: 'Checkout',
    });

    expect(bad.results[0]).toMatchObject({ type: 'error' });
    expect(none.results[0]).toMatchObject({ type: 'error' });
  });

  it('keeps the system the evidence was read in, a short summary and the link', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });

    await run(tool, {
      entity: 'service',
      name: 'cart',
      field: 'kind',
      value: 'service',
      evidence_source: 'GitHub',
      summary: 'services.yaml lists cart',
      evidence: 'additional_services entry',
      url: 'https://github.com/acme/repo/blob/main/services.yaml',
    });

    const [service] = (await client.listServices(request, {})).filter((s) => s.name === 'cart');
    expect(service.suggestions).toEqual([
      expect.objectContaining({
        source: 'nightshift-agent',
        evidence_source: 'github',
        summary: 'services.yaml lists cart',
        evidence: 'additional_services entry',
        url: 'https://github.com/acme/repo/blob/main/services.yaml',
      }),
    ]);
    expect(service.meta?.kind?.observation).toMatchObject({ evidence_source: 'github' });
  });

  it.each(['github', 'pagerduty', 'rootly'])(
    'refuses a %s report with no link or no quote, and says what to add',
    async (system) => {
      const { client } = setupOwnership();
      const tool = createOwnershipReportTool({ getOwnership: () => client });
      const base = { entity: 'service', name: 'cart', field: 'owner', value: 'Checkout' };

      const noLink = await run(tool, { ...base, evidence_source: system, evidence: 'owner: x' });
      const noQuote = await run(tool, {
        ...base,
        evidence_source: system,
        url: 'https://example.com/page',
      });
      const ok = await run(tool, {
        ...base,
        evidence_source: system,
        evidence: 'owner: x',
        url: 'https://example.com/page',
      });

      expect(noLink.results[0]).toMatchObject({ type: 'error' });
      expect(JSON.stringify(noLink.results[0])).toContain('url');
      expect(noQuote.results[0]).toMatchObject({ type: 'error' });
      expect(JSON.stringify(noQuote.results[0])).toContain('evidence');
      expect(ok.results[0]).not.toMatchObject({ type: 'error' });
    }
  );

  it('names the system from the link host when the agent names none or one we do not know', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });

    await run(tool, {
      entity: 'service',
      name: 'cart',
      field: 'kind',
      value: 'service',
      evidence_source: 'my-wiki',
      evidence: 'Service P123',
      url: 'https://acme.pagerduty.com/service-directory/P123',
    });

    const [service] = (await client.listServices(request, {})).filter((s) => s.name === 'cart');
    expect(service.suggestions?.[0]).toMatchObject({ evidence_source: 'pagerduty' });
  });

  it('refuses an evidence source it does not know when there is no link to tell it by', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });

    const { results } = await run(tool, {
      entity: 'service',
      name: 'cart',
      field: 'kind',
      value: 'service',
      evidence_source: 'my-wiki',
    });

    expect(JSON.stringify(results[0])).toContain('evidence_source is required');
    expect(await client.listServices(request, {})).toEqual([]);
  });

  it('keeps only web links', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });
    await run(tool, {
      entity: 'service',
      name: 'cart',
      field: 'kind',
      value: 'service',
      evidence_source: 'slack',
      url: 'javascript:alert(1)',
    });
    const [service] = await client.listServices(request, {});
    expect(service.suggestions?.[0]).not.toHaveProperty('url');
  });

  it('refuses a summary over 120 characters in its schema, and is fine at 120', () => {
    const tool = createOwnershipReportTool({ getOwnership: () => undefined });
    const parsed = tool.schema as unknown as { safeParse: (v: unknown) => { success: boolean } };

    expect(parsed.safeParse({ entity: 'team', name: 'a', summary: 'x'.repeat(121) }).success).toBe(
      false
    );
    expect(parsed.safeParse({ entity: 'team', name: 'a', summary: 'x'.repeat(120) }).success).toBe(
      true
    );
  });
});
