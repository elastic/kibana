/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { setupOwnership } from '../../ownership/ownership_test_utils';
import { createOwnershipReportTool, OWNERSHIP_REPORT_TOOL_ID, withLink } from './tool';

const request = httpServerMock.createKibanaRequest();

type Run = { results: Array<{ type: string; data?: unknown }> };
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

    await tool.handler({ entity: 'service', name: 'api' }, { request } as never);

    expect(observe).toHaveBeenCalledTimes(1);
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
        evidence: 'additional_services entry https://github.com/acme/repo/blob/main/services.yaml',
      }),
    ]);
    expect(service.meta?.kind?.observation).toMatchObject({ evidence_source: 'github' });
  });

  it('drops an evidence source it does not know and still accepts the report', async () => {
    const { client } = setupOwnership();
    const tool = createOwnershipReportTool({ getOwnership: () => client });

    const { results } = await run(tool, {
      entity: 'service',
      name: 'cart',
      field: 'kind',
      value: 'service',
      evidence_source: 'my-wiki',
    });

    expect(results[0]).toMatchObject({ data: { status: 'suggested' } });
    const [service] = (await client.listServices(request, {})).filter((s) => s.name === 'cart');
    expect(service.suggestions?.[0]).not.toHaveProperty('evidence_source');
  });

  it('refuses a summary over 120 characters in its schema, and cuts the text, not the link', () => {
    const tool = createOwnershipReportTool({ getOwnership: () => undefined });
    const parsed = tool.schema as unknown as { safeParse: (v: unknown) => { success: boolean } };

    expect(parsed.safeParse({ entity: 'team', name: 'a', summary: 'x'.repeat(121) }).success).toBe(
      false
    );
    expect(parsed.safeParse({ entity: 'team', name: 'a', summary: 'x'.repeat(120) }).success).toBe(
      true
    );
    const url = 'https://example.com/a';
    const joined = withLink('x'.repeat(500), url)!;
    expect(joined).toHaveLength(500);
    expect(joined.endsWith(url)).toBe(true);
  });
});
