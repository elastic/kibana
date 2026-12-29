/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import type { SessionReplayPlayerProps } from '@kbn/session-replay-player';
import { ErrorReplay } from './error_replay';

const mockFetch = jest.fn();
const mockPlayer = jest.fn<null, [SessionReplayPlayerProps]>(() => null);
jest.mock('../../../hooks/use_api_client', () => ({
  useApiClient: () => ({ fetch: mockFetch }),
}));
jest.mock('@kbn/session-replay-player', () => ({
  parseReplayEvents: jest.fn(),
  SessionReplayPlayer: (props: SessionReplayPlayerProps) => mockPlayer(props),
}));

const props = {
  serviceName: 'shop',
  sessionId: 'session',
  timestamp: '2026-12-13T12:00:08.500Z',
  replay: { offsetMs: 8500, cluster: 'eu' },
};

const showReplay = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Show session replay' }));

describe('ErrorReplay', () => {
  beforeEach(() => {
    mockPlayer.mockClear();
    mockFetch.mockReset().mockResolvedValue({ events: [] });
  });

  it('mounts the player only on click and unmounts it when hidden', async () => {
    render(<ErrorReplay {...props} />);
    expect(mockPlayer).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();

    showReplay();
    const [{ initialOffsetMs, recording, markers }] = mockPlayer.mock.calls[0];
    expect(initialOffsetMs).toBe(3500);
    expect(markers).toEqual([
      expect.objectContaining({ kind: 'error', timestamp: Date.parse(props.timestamp) }),
    ]);
    if (recording.status === 'available') {
      await recording.loadEvents({ signal: new AbortController().signal });
    }
    expect(mockFetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/events',
      expect.objectContaining({
        params: { path: { serviceName: 'shop', sessionId: 'session' }, query: { cluster: 'eu' } },
      })
    );

    const hide = screen.getByRole('button', { name: 'Hide session replay' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(hide);
    expect(screen.queryByTestId('digitalExperienceSessionReplay')).not.toBeInTheDocument();
  });

  it('starts at zero for early errors and closes when moving to another occurrence', () => {
    const { rerender } = render(
      <ErrorReplay {...props} replay={{ ...props.replay, offsetMs: 2000 }} />
    );
    showReplay();
    expect(mockPlayer.mock.calls[0][0].initialOffsetMs).toBe(0);

    rerender(<ErrorReplay {...props} timestamp="2026-12-13T12:00:20.000Z" />);
    expect(screen.getByRole('button', { name: 'Show session replay' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByTestId('digitalExperienceSessionReplay')).not.toBeInTheDocument();
  });
});
