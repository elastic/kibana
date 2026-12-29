/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { UserMessage } from '../user_message/user_message';
import { createUserMessageEvent } from './user_message_event.factory';
import { UserMessageEvent } from './user_message_event';

jest.mock('../user_message/user_message', () => ({
  UserMessage: jest.fn(() => null),
}));

const mockUserMessage = jest.mocked(UserMessage);

describe('UserMessageEvent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('hands the status of a steer the agent has not read to the message', () => {
    const steer = createUserMessageEvent({
      data: { message: 'actually trace data', steer: { execution_id: 'exec-1' } },
    });
    render(<UserMessageEvent event={steer} steerState="waiting" />);

    expect(mockUserMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        steerStatus: 'Waiting for the agent',
      }),
      expect.anything()
    );
  });

  it('uses the label for a steer that waits for the person to answer a prompt', () => {
    const steer = createUserMessageEvent({
      data: { message: 'actually trace data', steer: { execution_id: 'exec-1' } },
    });
    render(<UserMessageEvent event={steer} steerState="before_pause" />);

    expect(mockUserMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        steerStatus: 'Will be read after you answer the prompt',
      }),
      expect.anything()
    );
  });

  it('has no status on an ordinary message', () => {
    render(<UserMessageEvent event={createUserMessageEvent()} />);

    expect(mockUserMessage).toHaveBeenCalledWith(
      expect.objectContaining({ steerStatus: undefined }),
      expect.anything()
    );
  });

  it("sets a steer the agent has not read in by the agent's text inset, from the start edge only", () => {
    const steer = createUserMessageEvent({
      data: { message: 'actually trace data', steer: { execution_id: 'exec-1' } },
    });
    render(<UserMessageEvent event={steer} steerState="waiting" />);

    expect(screen.getByTestId('agentBuilderSteerMessage')).toHaveStyleRule(
      'margin-inline-start',
      'calc(24px + 12px)'
    );
    expect(screen.getByTestId('agentBuilderSteerMessage')).toHaveStyleRule(
      'inline-size',
      'calc(100% - calc(24px + 12px))'
    );
  });

  it('keeps an ordinary message at the timeline edge', () => {
    render(<UserMessageEvent event={createUserMessageEvent()} />);

    expect(screen.queryByTestId('agentBuilderSteerMessage')).not.toBeInTheDocument();
  });

  describe('rendering cost', () => {
    it('does not render again when its parent renders with the same props', () => {
      const event = createUserMessageEvent();
      const { rerender } = render(<UserMessageEvent event={event} />);
      expect(mockUserMessage).toHaveBeenCalledTimes(1);

      rerender(<UserMessageEvent event={event} />);

      expect(mockUserMessage).toHaveBeenCalledTimes(1);
    });

    it('renders again when its event changes', () => {
      const event = createUserMessageEvent();
      const { rerender } = render(<UserMessageEvent event={event} />);

      rerender(<UserMessageEvent event={{ ...event }} />);

      expect(mockUserMessage).toHaveBeenCalledTimes(2);
    });
  });
});
