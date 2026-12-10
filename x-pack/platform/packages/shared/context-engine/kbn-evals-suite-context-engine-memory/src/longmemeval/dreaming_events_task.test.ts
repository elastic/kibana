/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { cleanupDreamingEventsExample, dreamingEventsIds, inSpace } from './dreaming_events_task';
import type { DreamingKbnClient } from './dreaming_events_task';

describe('dreamingEventsIds', () => {
  it('gives each question its own space, AI index, agent and sessions in a run', () => {
    const first = dreamingEventsIds('run1', 'gpt4_59149c77');
    const second = dreamingEventsIds('run1', '0862e8bf_abs');

    expect(first.spaceId).toBe('lme-ev-run1-gpt4-59149c77');
    expect(first.aiIndexId).toBe('lme-ev-run1-gpt4-59149c77');
    expect(second.spaceId).toBe('lme-ev-run1-0862e8bf-abs');
    expect(first.backingIndex).toBe('ai-index-idx-lme-ev-run1-gpt4-59149c77');
    expect(first.answerAgentId).toBe('lme-answer-run1-gpt4-59149c77');
    expect(first.sessionPrefix).toBe('lme-ev-run1-gpt4-59149c77-s');
    expect(first.spaceId).not.toBe(second.spaceId);
  });

  it('keeps two runs of the same question apart', () => {
    expect(dreamingEventsIds('run1', 'q').spaceId).not.toBe(dreamingEventsIds('run2', 'q').spaceId);
  });

  it('makes a space id Kibana accepts: lowercase letters, digits and hyphens', () => {
    expect(dreamingEventsIds('run1', 'Q_1.A').spaceId).toMatch(/^[a-z0-9-]+$/);
  });
});

describe('inSpace', () => {
  it('sends every request into the space, keeping the rest of the request', async () => {
    const request = jest.fn().mockResolvedValue({ data: {} });
    const scoped = inSpace({ request }, 'my-space');

    await scoped.request({
      method: 'POST',
      path: '/api/agent_builder/converse',
      headers: { a: 'b' },
      body: { x: 1 },
    });

    expect(request).toHaveBeenCalledWith({
      method: 'POST',
      path: '/s/my-space/api/agent_builder/converse',
      headers: { a: 'b' },
      body: { x: 1 },
    });
  });
});

describe('cleanupDreamingEventsExample', () => {
  const ids = dreamingEventsIds('run1', 'q1');
  const log = { warning: jest.fn() } as unknown as ToolingLog;

  beforeEach(() => jest.mocked(log.warning).mockClear());

  const clients = (spacesDelete: jest.Mock = jest.fn().mockResolvedValue({})) => {
    const request = jest.fn().mockResolvedValue({ data: {} });
    const esClient = {
      indices: { delete: jest.fn().mockResolvedValue({}) },
      deleteByQuery: jest.fn().mockResolvedValue({}),
    } as unknown as Client;
    const kbnClient: DreamingKbnClient & { spaces: { delete: jest.Mock; create: jest.Mock } } = {
      request,
      spaces: { delete: spacesDelete, create: jest.fn() },
    };
    return { kbnClient, esClient, request, spacesDelete };
  };

  it('removes the agent and AI index inside the space, then the space itself', async () => {
    const { kbnClient, esClient, request, spacesDelete } = clients();

    await cleanupDreamingEventsExample({ kbnClient, esClient, ids, log });

    expect(request.mock.calls.map(([{ method, path }]) => `${method} ${path}`)).toEqual([
      `DELETE /s/${ids.spaceId}/api/agent_builder/agents/${ids.answerAgentId}`,
      `DELETE /s/${ids.spaceId}/api/context_engine/ai_index/${ids.aiIndexId}?delete_knowledge_indicators=true&delete_automations=true`,
    ]);
    expect(esClient.indices.delete).toHaveBeenCalledWith(
      { index: ids.backingIndex },
      { ignore: [404] }
    );
    expect(spacesDelete).toHaveBeenCalledWith(ids.spaceId);
    expect(log.warning).not.toHaveBeenCalled();
  });

  it('tries every step even when some fail, and says which failed', async () => {
    const { kbnClient, esClient, request, spacesDelete } = clients(
      jest.fn().mockRejectedValue(new Error('space gone'))
    );
    request.mockRejectedValueOnce(new Error('agent gone')).mockResolvedValue({ data: {} });
    jest.mocked(esClient.deleteByQuery).mockRejectedValue(new Error('security_exception'));

    await cleanupDreamingEventsExample({ kbnClient, esClient, ids, log });

    expect(request).toHaveBeenCalledTimes(2);
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(spacesDelete).toHaveBeenCalledTimes(1);
    expect(log.warning).toHaveBeenCalledTimes(3);
  });

  it('does not warn about what is already gone', async () => {
    const notFound = Object.assign(new Error('404 Not Found'), { status: 404 });
    const { kbnClient, esClient, request } = clients(jest.fn().mockRejectedValue(notFound));
    request.mockRejectedValue(notFound);

    await cleanupDreamingEventsExample({ kbnClient, esClient, ids, log });

    expect(log.warning).not.toHaveBeenCalled();
  });
});
