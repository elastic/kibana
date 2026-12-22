/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { DeliveredMessageStep as DeliveredMessageStepData } from '@kbn/agent-builder-common';
import { UserMessage } from '../../user_message/user_message';
import { DeliveredMessageStep } from './delivered_message_step';

jest.mock('../../user_message/user_message', () => ({
  UserMessage: jest.fn(() => <div data-test-subj="mockUserMessage" />),
}));

const step = {
  type: 'delivered_message',
  message: 'Make it shorter',
  delivered_at: '2026-01-01T00:00:00.000Z',
  author: { id: 'u1', username: 'bob' },
} as unknown as DeliveredMessageStepData;

describe('DeliveredMessageStep', () => {
  it('shows the steer as a message of its author, marked as a steer', () => {
    render(<DeliveredMessageStep step={step} />);

    expect(UserMessage).toHaveBeenCalledWith(
      expect.objectContaining({ input: 'Make it shorter', isSteer: true }),
      expect.anything()
    );
  });

  it('keeps size.xl above the steer and nothing below it', () => {
    render(<DeliveredMessageStep step={step} />);

    const wrapper = screen.getByTestId('agentBuilderDeliveredMessageStep');
    expect(wrapper).toHaveStyleRule('margin-block-start', expect.stringContaining('calc('));
    expect(wrapper).toHaveStyleRule('margin-block-end', expect.stringContaining('calc(-1 *'));
  });
});
