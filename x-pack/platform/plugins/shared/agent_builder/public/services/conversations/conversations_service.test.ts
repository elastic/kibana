/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import {
  ConversationAccessControlMode,
  ConversationAccessControlRole,
} from '@kbn/agent-builder-common';
import { publicApiPath, internalApiPath } from '../../../common/constants';
import { ConversationsService } from './conversations_service';

describe('ConversationsService', () => {
  it('creates an empty conversation for an agent', async () => {
    const post = jest.fn().mockResolvedValue({ id: 'conv-1' });
    const service = new ConversationsService({ http: { post } as never });

    const created = await service.create({ agentId: 'agent-1' });

    expect(post).toHaveBeenCalledWith(`${publicApiPath}/conversations`, {
      body: JSON.stringify({ agent_id: 'agent-1' }),
    });
    expect(created).toEqual({ id: 'conv-1' });
  });

  it('posts a thread to the threads endpoint of its parent', async () => {
    const response = { id: 'thread-1' };
    const http = httpServiceMock.createSetupContract();
    http.post.mockResolvedValue(response);
    const service = new ConversationsService({ http });

    const result = await service.createThread({
      parentConversationId: 'parent-1',
      cutEventId: 'event-7',
    });

    expect(http.post).toHaveBeenCalledWith(`${internalApiPath}/conversations/parent-1/threads`, {
      body: JSON.stringify({ cut_event_id: 'event-7' }),
    });
    expect(result).toEqual(response);
  });

  it('leaves the cut out of a thread request without one', async () => {
    const http = httpServiceMock.createSetupContract();
    http.post.mockResolvedValue({ id: 'thread-1' });
    const service = new ConversationsService({ http });

    await service.createThread({ parentConversationId: 'parent-1' });

    expect(http.post).toHaveBeenCalledWith(`${internalApiPath}/conversations/parent-1/threads`, {
      body: JSON.stringify({}),
    });
  });

  it('lists thread summaries for a parent conversation', async () => {
    const response = {
      results: [
        {
          id: 'thread-1',
          user: { id: 'user-1', username: 'jdoe', type: 'user' },
          title: 'Log volume spike',
          created_at: '2026-12-07T10:00:00.000Z',
          updated_at: '2026-12-07T10:05:00.000Z',
          read: true,
          message_count: 2,
          participant_count: 1,
        },
      ],
    };
    const http = httpServiceMock.createSetupContract();
    http.get.mockResolvedValue(response);
    const service = new ConversationsService({ http });

    const result = await service.listThreads({ parentConversationId: 'parent-1' });

    expect(http.get).toHaveBeenCalledWith(`${internalApiPath}/conversations/parent-1/threads`);
    expect(result).toEqual(response);
  });

  it('requests _search with the snake_case query mapping', async () => {
    const get = jest.fn().mockResolvedValue({
      pagination: { total: 0, page: 1, per_page: 25 },
      results: [],
    });
    const service = new ConversationsService({ http: { get } as never });

    await service.search({ query: 'sales', agentId: 'agent-1', page: 2, perPage: 25 });

    expect(get).toHaveBeenCalledWith(`${internalApiPath}/conversations/_search`, {
      query: {
        query: 'sales',
        agent_id: 'agent-1',
        page: 2,
        per_page: 25,
      },
    });
  });

  it('requests _search with a filter and no title query', async () => {
    const get = jest.fn().mockResolvedValue({
      pagination: { total: 0, page: 1, per_page: 25 },
      results: [],
    });
    const service = new ConversationsService({ http: { get } as never });

    await service.search({ filter: 'template_id: "investigation"', page: 1, perPage: 25 });

    expect(get).toHaveBeenCalledWith(`${internalApiPath}/conversations/_search`, {
      query: {
        filter: 'template_id: "investigation"',
        page: 1,
        per_page: 25,
      },
    });
  });

  it('posts events to the _add_events endpoint', async () => {
    const event = {
      type: 'text_note',
      data: { text: 'this is a note' },
    };
    const responseBody = {
      events: [
        {
          id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
          created_at: '2026-09-14T10:00:00.000Z',
          actor: { type: 'user', id: 'u_1', username: 'alice' },
          ...event,
        },
      ],
    };
    const post = jest.fn().mockResolvedValue(responseBody);
    const service = new ConversationsService({ http: { post } as never });

    const result = await service.addEvents({
      conversationId: 'conv-1',
      events: [event],
    });

    expect(post).toHaveBeenCalledWith(`${publicApiPath}/conversations/conv-1/_add_events`, {
      body: JSON.stringify({ events: [event] }),
    });
    expect(result).toEqual(responseBody);
  });

  it('updates conversation access control', async () => {
    const put = jest.fn().mockResolvedValue({
      access_mode: ConversationAccessControlMode.Private,
      entries: [],
    });
    const service = new ConversationsService({ http: { put } as never });
    const accessControl = {
      access_mode: ConversationAccessControlMode.Private,
      entries: [
        {
          type: 'user' as const,
          id: 'u_123',
          role: ConversationAccessControlRole.Member,
        },
      ],
    };

    await service.updateAccessControl({ conversationId: 'conversation-1', accessControl });

    expect(put).toHaveBeenCalledWith(
      `${publicApiPath}/conversations/conversation-1/access_control`,
      {
        body: JSON.stringify(accessControl),
      }
    );
  });
});
