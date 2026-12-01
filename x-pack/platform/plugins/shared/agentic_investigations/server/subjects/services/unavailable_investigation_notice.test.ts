/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { createConversationNotFoundError } from '@kbn/agent-builder-common';
import type {
  ConversationPublicClient,
  CycleContext,
  CycleHookExecutionContext,
} from '@kbn/agent-builder-server';
import type { SubjectsService } from './subjects_service';
import {
  createUnavailableInvestigationNotice,
  UNAVAILABLE_INVESTIGATION_NOTICE,
} from './unavailable_investigation_notice';

const THREAD_KEY = 'slack:T1:C1:1700000000.000100';
const CONVERSATION_ID = 'conversation-1';
const HOLDER_ID = 'investigation-1';

const setup = ({
  holder = HOLDER_ID,
  holderReadable = false,
  origin = { external_conversation_id: THREAD_KEY },
  previousExecutions = 0,
  resumed = false,
}: {
  holder?: string | null;
  holderReadable?: boolean;
  origin?: { external_conversation_id: string };
  previousExecutions?: number;
  resumed?: boolean;
} = {}) => {
  const findClaimHolder = jest.fn().mockResolvedValue(holder ?? undefined);
  const get = jest.fn(async (id: string) => {
    if (id === CONVERSATION_ID) {
      return { id, origin };
    }
    if (holderReadable) {
      return { id };
    }
    throw createConversationNotFoundError({ conversationId: id });
  });
  const logger = loggerMock.create();
  const hook = createUnavailableInvestigationNotice({
    getSubjectsService: () => ({ findClaimHolder } as unknown as SubjectsService),
    getConversationClient: async () => ({ get } as unknown as ConversationPublicClient),
  });
  const execution = {
    request: httpServerMock.createKibanaRequest(),
    spaceId: 'default',
    execution: { id: 'execution-1', roundId: 'round-1', resumed },
    conversation: {
      id: CONVERSATION_ID,
      access: 'readWrite',
      events: [],
      executions: Array.from({ length: previousExecutions }, (_, index) => ({
        id: `previous-${index}`,
      })),
    },
    services: { logger },
  } as unknown as CycleHookExecutionContext;

  const getNotes = async () => {
    const handler = await hook.getHandler(execution);
    if (!handler) {
      return undefined;
    }
    const append = jest.fn();
    await handler({} as CycleContext, { append });
    return append.mock.calls.map(([note]) => note);
  };

  return { getNotes, findClaimHolder, get, logger };
};

describe('createUnavailableInvestigationNotice', () => {
  it('tells the agent to open with the notice when the claiming investigation is unavailable', async () => {
    const { getNotes, findClaimHolder } = setup();

    await expect(getNotes()).resolves.toEqual([{ text: UNAVAILABLE_INVESTIGATION_NOTICE }]);
    expect(findClaimHolder).toHaveBeenCalledWith(
      { type: 'slack_thread', id: THREAD_KEY },
      'default'
    );
  });

  it.each([
    ['no investigation claimed the thread', { holder: null }],
    ['the conversation holds the claim itself', { holder: CONVERSATION_ID }],
    ['the caller can still continue the investigation', { holderReadable: true }],
    ['the conversation already had a turn', { previousExecutions: 1 }],
    ['the turn resumes a paused round', { resumed: true }],
  ])('adds no notice when %s', async (_, options) => {
    const { getNotes } = setup(options);

    await expect(getNotes()).resolves.toBeUndefined();
  });

  it('adds no notice to a conversation with no external origin', async () => {
    const { getNotes, findClaimHolder, get } = setup();
    get.mockResolvedValueOnce({ id: CONVERSATION_ID });

    await expect(getNotes()).resolves.toBeUndefined();
    expect(findClaimHolder).not.toHaveBeenCalled();
  });

  it('answers without the notice when the claim lookup fails', async () => {
    const { getNotes, findClaimHolder, logger } = setup();
    findClaimHolder.mockRejectedValueOnce(new Error('claims unavailable'));

    await expect(getNotes()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('claims unavailable'));
  });
});
