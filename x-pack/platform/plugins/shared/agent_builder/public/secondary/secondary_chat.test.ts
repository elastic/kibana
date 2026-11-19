/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';
import { z } from '@kbn/zod/v4';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { SecondaryChat } from './secondary_chat';

const tool = (id: string) => ({ id, description: id, schema: z.object({}), handler: jest.fn() });

describe('SecondaryChat', () => {
  it("keeps the secondary app's tools and drops conversation-switching config", async () => {
    const chat = new SecondaryChat();
    chat.setSecondaryTools([tool('navigate')]);
    chat.setConfig({
      sessionTag: 'discover',
      agentId: 'some.agent',
      newConversation: true,
      browserApiTools: [tool('discover_set_query')],
      attachments: [{ id: 'a1' } as ConversationAttachment],
    });

    expect(await firstValueFrom(chat.config$)).toEqual({
      attachments: [{ id: 'a1' }],
      browserApiTools: [
        expect.objectContaining({ id: 'discover_set_query' }),
        expect.objectContaining({ id: 'navigate' }),
      ],
    });
  });

  it("drops the primary app's context but keeps the secondary app's tools on clear", async () => {
    const chat = new SecondaryChat();
    chat.setSecondaryTools([tool('navigate')]);
    chat.setConfig({ browserApiTools: [tool('discover_set_query')] });

    chat.clearConfig();

    expect(await firstValueFrom(chat.config$)).toEqual({
      attachments: undefined,
      browserApiTools: [expect.objectContaining({ id: 'navigate' })],
    });
  });

  it('forwards attachments to the conversation', () => {
    const chat = new SecondaryChat();
    const callbacks = { addAttachment: jest.fn(), removeAttachmentById: jest.fn() };
    chat.registerCallbacks(callbacks);

    chat.addAttachment({ id: 'a1', type: 'text', data: {} } as never);
    chat.removeAttachment('a1');

    expect(callbacks.addAttachment).toHaveBeenCalledWith({ id: 'a1', type: 'text', data: {} });
    expect(callbacks.removeAttachmentById).toHaveBeenCalledWith('a1');
  });
});
