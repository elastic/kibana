/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { setupOwnership } from '../../ownership/ownership_test_utils';
import { createOwnershipDecideTool } from './tool';

const request = httpServerMock.createKibanaRequest();

interface Run {
  results: Array<{ type: string; data?: unknown }>;
}
const run = async (tool: ReturnType<typeof createOwnershipDecideTool>, input: object) =>
  (await tool.handler(input as never, { request } as never)) as unknown as Run;

const withSuggestion = async () => {
  const { client } = setupOwnership();
  await client.upsertTeam(request, undefined, { name: 'Checkout', slack_channel: '#a' });
  await client.observe(request, {
    entity: 'team',
    name: 'Checkout',
    field: 'slack_channel',
    value: '#b',
    source: 'nightshift-agent',
    evidence_source: 'slack',
  });
  return client;
};
const input = { entity: 'team', name: 'Checkout', field: 'slack_channel', value: '#b' };

describe('the ownership decide tool', () => {
  it('accepts a suggested field of a team, as the Teams page does', async () => {
    const client = await withSuggestion();
    const tool = createOwnershipDecideTool({ getOwnership: () => client });

    const { results } = await run(tool, { ...input, decision: 'accept' });

    expect(results[0]).toMatchObject({ data: { decision: 'accept', field: 'slack_channel' } });
    const team = await client.getTeam(request, 'checkout');
    expect(team.slack_channel).toBe('#b');
    expect(team.suggestions ?? []).toEqual([]);
  });

  it('dismisses a suggestion and keeps the current value', async () => {
    const client = await withSuggestion();
    const tool = createOwnershipDecideTool({ getOwnership: () => client });

    await run(tool, { ...input, decision: 'dismiss' });

    const team = await client.getTeam(request, 'checkout');
    expect(team.slack_channel).toBe('#a');
    expect(team.suggestions ?? []).toEqual([]);
  });

  it('says so, and changes nothing, when there is no such suggestion', async () => {
    const client = await withSuggestion();
    const tool = createOwnershipDecideTool({ getOwnership: () => client });

    const { results } = await run(tool, { ...input, value: '#zzz', decision: 'accept' });

    expect(results[0].type).toBe('error');
    expect((await client.getTeam(request, 'checkout')).slack_channel).toBe('#a');
  });
});
