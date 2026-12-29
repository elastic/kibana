/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { EventActorType } from '@kbn/agent-builder-common';
import { createDeliveredMessageStep } from '@kbn/agent-builder-common/chat/conversation';
import { UserMessage } from '../../user_message/user_message';
import { DeliveredMessageStep } from './delivered_message_step';

jest.mock('../../user_message/user_message', () => ({
  UserMessage: jest.fn(() => <div data-test-subj="mockUserMessage" />),
}));

const step = createDeliveredMessageStep({
  event_id: 'steer-1',
  author: { type: EventActorType.user, id: 'u1', username: 'bob' },
  is_run_owner: true,
  message: 'Make it shorter',
  delivered_at: '2026-01-01T00:00:00.000Z',
  cycle: 1,
});

describe('DeliveredMessageStep', () => {
  it('shows the steer as a message of its author', () => {
    render(<DeliveredMessageStep step={step} />);

    expect(UserMessage).toHaveBeenCalledWith(
      expect.objectContaining({ input: 'Make it shorter', startedAt: '2026-01-01T00:00:00.000Z' }),
      expect.anything()
    );
  });
});
