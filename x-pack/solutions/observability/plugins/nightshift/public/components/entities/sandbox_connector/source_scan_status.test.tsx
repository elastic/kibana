/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import { I18nProvider } from '@kbn/i18n-react';
import {
  EMPTY_SCAN_COUNTS,
  type SourceScanStatus,
} from '@kbn/nightshift-investigations-plugin/common';
import { SourceScanStatusLine } from './source_scan_status';

const status = (overrides: Partial<SourceScanStatus> = {}): SourceScanStatus => ({
  scan_id: 's1',
  source: 'rootly',
  connector_id: 'rootly-1',
  state: 'done',
  counts: { ...EMPTY_SCAN_COUNTS, teams: 8, services: 21, incidents: 100, wiki_pages: 40 },
  truncated: false,
  started_at: '2026-12-01T00:00:00Z',
  finished_at: '2026-12-01T00:01:00Z',
  ...overrides,
});

const renderLine = (
  value: SourceScanStatus,
  actions: { onRetry?: () => void; onEditConnector?: () => void; hideLinks?: boolean } = {}
) =>
  render(
    <I18nProvider>
      <MemoryRouter>
        <SourceScanStatusLine status={value} testSubjectPrefix="card" {...actions} />
        <Route
          path="*"
          render={({ location }) => (
            <div data-test-subj="location">{location.pathname + location.search}</div>
          )}
        />
      </MemoryRouter>
    </I18nProvider>
  );

describe('SourceScanStatusLine', () => {
  it('shows a spinner and the counts so far while scanning', () => {
    renderLine(status({ state: 'running', finished_at: undefined }));

    expect(screen.getByTestId('card-scanRunning')).toHaveTextContent(
      'Scanning… 8 teams, 21 services, 100 incidents so far'
    );
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows just Scanning before anything is found', () => {
    renderLine(
      status({ state: 'running', counts: { ...EMPTY_SCAN_COUNTS }, finished_at: undefined })
    );
    expect(screen.getByTestId('card-scanRunning')).toHaveTextContent(/^Scanning…/);
  });

  it('says where to track a running scan, and goes to Settings without waiting', () => {
    renderLine(status({ state: 'running', finished_at: undefined }));
    expect(screen.getByTestId('card-scanTrack')).toHaveTextContent(
      'Track progress in Settings › Connectors'
    );
    fireEvent.click(screen.getByTestId('card-scanTrack'));
    expect(screen.getByTestId('location')).toHaveTextContent('/settings');
  });

  it('has no hand-off line once the scan is done', () => {
    renderLine(status());
    expect(screen.queryByTestId('card-scanTrack')).not.toBeInTheDocument();
  });

  it('shows what was found, and links to review it and to the wiki, narrowed to the source', () => {
    renderLine(status());

    expect(screen.getByTestId('card-scanDone')).toHaveTextContent(
      'Found 8 teams, 21 services, 100 incidents'
    );
    fireEvent.click(screen.getByTestId('card-scanReview'));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/teams?view=suggestions&source=rootly-1'
    );
    fireEvent.click(screen.getByTestId('card-scanWiki'));
    expect(screen.getByTestId('location')).toHaveTextContent('/knowledge/wiki?source=rootly-1');
  });

  it('keeps the summary but hides Review suggestions and See in wiki with hideLinks', () => {
    renderLine(status(), { hideLinks: true });

    expect(screen.getByTestId('card-scanDone')).toHaveTextContent('Found 8 teams');
    expect(screen.queryByTestId('card-scanReview')).not.toBeInTheDocument();
    expect(screen.queryByTestId('card-scanWiki')).not.toBeInTheDocument();
  });

  it('counts the services that need an owner and sends GitHub to the Services suggestions', () => {
    renderLine(
      status({
        source: 'github',
        connector_id: 'gh',
        counts: { ...EMPTY_SCAN_COUNTS, repos: 30, services: 30, services_needing_owner: 12 },
        truncated: true,
      })
    );

    expect(screen.getByTestId('card-scanDone')).toHaveTextContent(
      'Found 30 services (12 need an owner) · a limit was reached'
    );
    // GitHub writes no wiki entries, so there is nothing to see there.
    expect(screen.queryByTestId('card-scanWiki')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-scanReview'));
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/services?view=suggestions&source=gh'
    );
  });

  it('says why a scan failed', () => {
    renderLine(
      status({ state: 'failed', error: 'Check the API key: the source did not accept it.' })
    );

    expect(screen.getByTestId('card-scanFailed')).toHaveTextContent(
      'The scan failed. Check the API key'
    );
    expect(screen.queryByTestId('card-scanReview')).not.toBeInTheDocument();
  });

  describe('Retry and Edit connector', () => {
    const rejected = 'Check the API key: the source did not accept it.';

    it('offers Retry after the red failure text, and Edit connector for a rejected key', () => {
      const onRetry = jest.fn();
      const onEditConnector = jest.fn();
      renderLine(status({ state: 'failed', error: rejected }), { onRetry, onEditConnector });

      expect(screen.getByTestId('card-scanFailed')).toHaveTextContent(
        'The scan failed. Check the API key'
      );
      fireEvent.click(screen.getByTestId('card-scanRetry'));
      fireEvent.click(screen.getByTestId('card-scanEditConnector'));
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onEditConnector).toHaveBeenCalledTimes(1);
    });

    it('offers only Retry when the failure is not a rejected key', () => {
      renderLine(status({ state: 'failed', error: 'The source is rate limiting requests.' }), {
        onRetry: jest.fn(),
        onEditConnector: jest.fn(),
      });

      expect(screen.getByTestId('card-scanRetry')).toBeInTheDocument();
      expect(screen.queryByTestId('card-scanEditConnector')).not.toBeInTheDocument();
    });

    it('offers Retry after an interrupted scan, without Edit connector', () => {
      renderLine(status({ state: 'interrupted' }), {
        onRetry: jest.fn(),
        onEditConnector: jest.fn(),
      });

      expect(screen.getByTestId('card-scanInterrupted')).toHaveTextContent('interrupted');
      expect(screen.getByTestId('card-scanRetry')).toBeInTheDocument();
      expect(screen.queryByTestId('card-scanEditConnector')).not.toBeInTheDocument();
    });

    it('offers nothing on a healthy line', () => {
      renderLine(status({ state: 'done' }), { onRetry: jest.fn() });

      expect(screen.queryByTestId('card-scanRetry')).not.toBeInTheDocument();
    });
  });
});
