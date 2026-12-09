/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { useSessionScanIds } from '../../../components/entities/sandbox_connector/use_scan_feed';
import { useExploreConnectedSources } from './use_explore_connected_sources';
import {
  CONNECT_SOURCES_TITLE,
  getOnboardingMapHeight,
  ONBOARDING_MAP_HEIGHT_CSS,
  ONBOARDING_MAP_HEIGHT_NARROW_CSS,
  OnboardingConnectSourcesStep,
} from './connect_sources_step';

jest.mock('../../../components/entities/sandbox_connector/connect_sources_grid', () => ({
  ...jest.requireActual('../../../components/entities/sandbox_connector/connect_sources_grid'),
  ConnectSourcesGrid: ({
    filter,
    trailing,
    compact,
    hideLinks,
  }: {
    filter: (id: string) => boolean;
    trailing?: React.ReactNode;
    compact?: boolean;
    hideLinks?: boolean;
  }) => (
    <div
      data-test-subj={`grid-${filter.name}`}
      data-compact={String(Boolean(compact))}
      data-hide-links={String(Boolean(hideLinks))}
    >
      {trailing}
    </div>
  ),
}));

jest.mock('../../../components/entities/sandbox_connector/scan_map_panel', () => ({
  ScanMapPanel: ({ height, alwaysShow }: { height?: number; alwaysShow?: boolean }) => (
    <div data-test-subj="scanMapPanel" data-height={height} data-always-show={String(alwaysShow)} />
  ),
}));

jest.mock('./use_explore_connected_sources', () => ({ useExploreConnectedSources: jest.fn() }));
jest.mock('./use_stop_session_scans_on_leave', () => ({ useStopSessionScansOnLeave: jest.fn() }));

jest.mock('../../../components/entities/sandbox_connector/use_scan_feed', () => ({
  useSessionScanIds: jest.fn(() => []),
}));

const scansRunning = (ids: string[]) => jest.mocked(useSessionScanIds).mockReturnValue(ids);

describe('OnboardingConnectSourcesStep', () => {
  it('starts exploring the connected sources on mount', () => {
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );
    expect(useExploreConnectedSources).toHaveBeenCalled();
  });

  beforeEach(() => scansRunning([]));

  it('hides the scan result links on the cards', () => {
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );
    expect(screen.getByTestId('grid-isAdditionalType')).toHaveAttribute('data-hide-links', 'true');
  });

  it('is titled Connect other sources', () => {
    expect(CONNECT_SOURCES_TITLE).toBe('Connect other sources');
  });

  it('shows the additional types and nothing else', () => {
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );

    expect(screen.getByTestId('grid-isAdditionalType')).toBeEmptyDOMElement();
  });

  it('shows the map and the cards heading from the start, before any scan', () => {
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );
    expect(screen.getByTestId('scanMapPanel')).toHaveAttribute('data-always-show', 'true');
    expect(screen.getByTestId('nightshiftOnboardingConnectMore')).toHaveTextContent(
      'Connect more sources'
    );
  });

  it('puts the live scan map above the cards, under a quiet heading, once a scan runs', () => {
    scansRunning(['scan-1']);
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );

    const grid = screen.getByTestId('grid-isAdditionalType');
    const panel = screen.getByTestId('scanMapPanel');
    const heading = screen.getByTestId('nightshiftOnboardingConnectMore');
    expect(heading).toHaveTextContent('Connect more sources');
    expect(panel.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the cards in the compact row before any scan, so nothing moves', () => {
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );
    expect(screen.getByTestId('grid-isAdditionalType')).toHaveAttribute('data-compact', 'true');
  });

  it('puts the cards in a compact row directly under the map once a scan runs', () => {
    scansRunning(['scan-1']);
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );
    expect(screen.getByTestId('grid-isAdditionalType')).toHaveAttribute('data-compact', 'true');
    const step = screen.getByTestId('nightshiftOnboardingConnectSourcesStep');
    expect(Array.from(step.children).map((el) => el.getAttribute('data-test-subj'))).toEqual([
      'scanMapPanel',
      null, // spacer
      'nightshiftOnboardingConnectMore',
      null, // spacer
      'grid-isAdditionalType',
    ]);
  });

  it('passes the map a cinematic height from the viewport', () => {
    window.innerWidth = 1440;
    window.innerHeight = 900;
    scansRunning(['scan-1']);
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );
    expect(ONBOARDING_MAP_HEIGHT_CSS).toBe('clamp(260px, 34vh, 400px)');
    expect(ONBOARDING_MAP_HEIGHT_NARROW_CSS).toBe('clamp(240px, 62.5vw, 400px)');
    expect(screen.getByTestId('scanMapPanel')).toHaveAttribute('data-height', '306');
  });

  it.each([
    [1440, 900, 306],
    [1440, 600, 260],
    [1920, 1400, 400],
    [700, 900, 400],
    [375, 800, 240],
    [600, 900, 375],
  ])('computes the map height for %ix%i as %i', (width, height, expected) => {
    expect(getOnboardingMapHeight(width, height)).toBe(expected);
  });
});
