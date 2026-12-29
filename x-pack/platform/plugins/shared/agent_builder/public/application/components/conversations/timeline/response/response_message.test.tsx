/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { createExecutionTerminatedEvent } from '../items/execution_terminated_event.factory';
import { ResponseActions } from './response_actions';
import { ResponseMessage } from './response_message';

jest.mock('./chat_message_text', () => ({
  ChatMessageText: jest.fn(() => null),
}));

jest.mock('./streaming_text', () => ({
  StreamingText: jest.fn(() => null),
}));

jest.mock('./response_actions', () => ({
  ResponseActions: jest.fn(() => null),
}));

const responseActionsMock = jest.mocked(ResponseActions);

const terminated = createExecutionTerminatedEvent();

describe('ResponseMessage', () => {
  beforeEach(() => {
    responseActionsMock.mockClear();
  });

  it('renders response actions after a completed response', () => {
    render(
      <ResponseMessage
        response={{ message: 'hi' }}
        steps={[]}
        isLatest
        isActive={false}
        startedAt="2025-01-01T09:00:00.000Z"
        isLoading={false}
        executionTerminatedEvent={terminated}
      />
    );

    expect(responseActionsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'hi',
        isVisible: true,
        executionTerminatedEvent: terminated,
        steps: [],
      }),
      expect.anything()
    );
  });

  it('does not render response actions when there is no message (e.g. an answered pause)', () => {
    render(
      <ResponseMessage
        response={{ message: '' }}
        steps={[]}
        isLatest
        isActive={false}
        startedAt="2025-01-01T09:00:00.000Z"
        isLoading={false}
        executionTerminatedEvent={terminated}
      />
    );

    expect(responseActionsMock).not.toHaveBeenCalled();
  });

  it('does not render response actions while loading', () => {
    render(
      <ResponseMessage
        response={{ message: 'hi' }}
        steps={[]}
        isLatest
        isActive={false}
        startedAt="2025-01-01T09:00:00.000Z"
        isLoading={true}
        executionTerminatedEvent={terminated}
      />
    );

    expect(responseActionsMock).not.toHaveBeenCalled();
  });

  it('keeps the action icons visible on the latest reply', () => {
    render(
      <ResponseMessage
        response={{ message: 'hi' }}
        steps={[]}
        isLoading={false}
        executionTerminatedEvent={terminated}
        isLatest
        isActive={false}
        startedAt="2026-01-01T00:00:00.000Z"
      />
    );

    expect(responseActionsMock).toHaveBeenCalledWith(
      expect.objectContaining({ isVisible: true, isTimeVisible: false }),
      expect.anything()
    );
  });

  it('shows the action icons and the time of an older reply only while it is active', () => {
    const props = {
      response: { message: 'hi' },
      steps: [],
      isLoading: false,
      executionTerminatedEvent: terminated,
      isLatest: false,
      startedAt: '2026-01-01T00:00:00.000Z',
    };
    const { rerender } = render(<ResponseMessage {...props} isActive={false} />);

    expect(responseActionsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ isVisible: false, isTimeVisible: false }),
      expect.anything()
    );

    rerender(<ResponseMessage {...props} isActive />);

    expect(responseActionsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ isVisible: true, isTimeVisible: true }),
      expect.anything()
    );
  });
});
