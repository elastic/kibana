/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReplayDurationButton } from './replay_duration_button';
import { clearCachedPreviews } from './replay_preview_cache';

const mockFetch = jest.fn();
// One client for every render, as the hook gives, so effects that depend on it do not rerun.
const mockApiClient = { fetch: (...args: unknown[]) => mockFetch(...args) };
jest.mock('../../../hooks/use_api_client', () => ({ useApiClient: () => mockApiClient }));

const mockExtract = jest.fn();
jest.mock('@kbn/session-replay-player', () => ({
  parseReplayEvents: (events: unknown[]) => events,
  extractThumbnailSnapshot: (events: unknown[]) => mockExtract(events),
  SessionReplayThumbnail: ({ snapshot }: { snapshot?: unknown }) => (
    <div data-test-subj="thumbnail" data-drawn={String(snapshot !== undefined)} />
  ),
}));

const SNAPSHOT = { viewport: { width: 800, height: 600 }, fullSnapshot: { type: 2 } };

const renderButton = (props: { compact?: boolean; cluster?: string | null } = {}) =>
  render(
    <ReplayDurationButton
      {...props}
      serviceName="shop"
      sessionId="s-1"
      duration="3m 20s"
      href="/app/digital_experience/shop/sessions/s-1?focus=replay"
    />
  );

const hover = () => fireEvent.mouseOver(screen.getByTestId('digitalExperienceSessionPlayReplay'));

describe('ReplayDurationButton', () => {
  beforeEach(() => {
    clearCachedPreviews();
    mockFetch.mockReset().mockResolvedValue({ events: [{ type: 4 }], nextCursor: undefined });
    mockExtract.mockReset().mockReturnValue(SNAPSHOT);
  });

  it('shows the duration and opens the session', () => {
    renderButton();

    const button = screen.getByTestId('digitalExperienceSessionPlayReplay');
    expect(button).toHaveTextContent('3m 20s');
    expect(button).toHaveAttribute(
      'href',
      '/app/digital_experience/shop/sessions/s-1?focus=replay'
    );
    expect(button).toHaveAccessibleName('Play the replay of this session, 3m 20s long');
  });

  it('names its own element in the compact variant, with the same link', () => {
    renderButton({ compact: true });

    const button = screen.getByTestId('digitalExperienceSessionPlayReplay');
    expect(button).toHaveTextContent('3m 20s');
    expect(button).toHaveAttribute(
      'href',
      '/app/digital_experience/shop/sessions/s-1?focus=replay'
    );
    expect(button).toHaveAttribute('data-ebt-element', 'sessionsRailPlayReplayButton');
  });

  it('reads nothing until it is hovered', () => {
    renderButton();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('previews the first frame of the recording on hover, from the first page of its events', async () => {
    renderButton();

    hover();

    expect(await screen.findByTestId('thumbnail')).toHaveAttribute('data-drawn', 'true');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/events',
      expect.objectContaining({ params: { path: { serviceName: 'shop', sessionId: 's-1' } } })
    );
    expect(mockExtract).toHaveBeenCalledWith([{ type: 4 }]);
  });

  it('reads the preview from the cluster of a session that lives on a remote one', async () => {
    renderButton({ cluster: 'eu-west' });

    hover();

    expect(await screen.findByTestId('thumbnail')).toHaveAttribute('data-drawn', 'true');
    expect(mockFetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/applications/{serviceName}/sessions/{sessionId}/replay/events',
      expect.objectContaining({
        params: { path: { serviceName: 'shop', sessionId: 's-1' }, query: { cluster: 'eu-west' } },
      })
    );
  });

  it('shows the placeholder when the recording has no first frame', async () => {
    mockExtract.mockReturnValue(undefined);
    renderButton();

    hover();

    expect(await screen.findByTestId('thumbnail')).toHaveAttribute('data-drawn', 'false');
  });

  it('says the preview is unavailable when the read fails, and reads again on the next hover', async () => {
    mockFetch.mockRejectedValueOnce(new Error('boom'));
    renderButton();
    hover();

    expect(
      await screen.findByTestId('digitalExperienceSessionReplayPreviewError')
    ).toHaveTextContent('Preview unavailable');
    expect(screen.queryByTestId('thumbnail')).not.toBeInTheDocument();

    fireEvent.mouseOut(screen.getByTestId('digitalExperienceSessionPlayReplay'));
    await waitFor(() =>
      expect(
        screen.queryByTestId('digitalExperienceSessionReplayPreviewError')
      ).not.toBeInTheDocument()
    );
    hover();

    expect(await screen.findByTestId('thumbnail')).toHaveAttribute('data-drawn', 'true');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('reads the page once for several hovers', async () => {
    renderButton();
    hover();
    await screen.findByTestId('thumbnail');

    fireEvent.mouseOut(screen.getByTestId('digitalExperienceSessionPlayReplay'));
    await waitFor(() => expect(screen.queryByTestId('thumbnail')).not.toBeInTheDocument());
    hover();

    expect(await screen.findByTestId('thumbnail')).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for a session another button already read', async () => {
    const first = renderButton();
    hover();
    await screen.findByTestId('thumbnail');
    first.unmount();

    renderButton();
    hover();

    expect(await screen.findByTestId('thumbnail')).toHaveAttribute('data-drawn', 'true');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a read in flight when the button renders again', async () => {
    let resolveFetch: (page: { events: unknown[] }) => void = () => {};
    mockFetch.mockReturnValue(new Promise((resolve) => (resolveFetch = resolve)));
    const { rerender } = renderButton();
    hover();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    rerender(
      <ReplayDurationButton
        serviceName="shop"
        sessionId="s-1"
        duration="3m 21s"
        href="/app/digital_experience/shop/sessions/s-1?focus=replay"
      />
    );
    await act(async () => {
      resolveFetch({ events: [{ type: 4 }] });
    });

    expect(await screen.findByTestId('thumbnail')).toHaveAttribute('data-drawn', 'true');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  describe('hover intent', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('reads nothing while the pointer only passes over the button', () => {
      renderButton();

      hover();
      act(() => {
        jest.advanceTimersByTime(150);
      });
      fireEvent.mouseOut(screen.getByTestId('digitalExperienceSessionPlayReplay'));
      act(() => {
        jest.advanceTimersByTime(500);
      });

      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('reads the page once the pointer has stayed', async () => {
      renderButton();

      hover();
      act(() => {
        jest.advanceTimersByTime(250);
      });

      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
      expect(await screen.findByTestId('thumbnail')).toBeInTheDocument();
    });
  });
});
