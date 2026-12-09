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
import { CONNECT_SOURCES_TITLE, OnboardingConnectSourcesStep } from './connect_sources_step';

jest.mock('../../../components/entities/sandbox_connector/connect_sources_grid', () => ({
  ...jest.requireActual('../../../components/entities/sandbox_connector/connect_sources_grid'),
  ConnectSourcesGrid: ({
    filter,
    trailing,
  }: {
    filter: (id: string) => boolean;
    trailing?: React.ReactNode;
  }) => <div data-test-subj={`grid-${filter.name}`}>{trailing}</div>,
}));

jest.mock('../../../components/entities/sandbox_connector/scan_map_panel', () => ({
  ScanMapPanel: () => <div data-test-subj="scanMapPanel" />,
}));

jest.mock('../../../components/entities/sandbox_connector/use_scan_feed', () => ({
  useSessionScanIds: jest.fn(() => []),
}));

const scansRunning = (ids: string[]) => jest.mocked(useSessionScanIds).mockReturnValue(ids);

describe('OnboardingConnectSourcesStep', () => {
  beforeEach(() => scansRunning([]));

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

  it('keeps the page as it was when no scan has started: no heading, map after nothing', () => {
    render(
      <I18nProvider>
        <OnboardingConnectSourcesStep />
      </I18nProvider>
    );
    expect(screen.queryByTestId('nightshiftOnboardingConnectMore')).not.toBeInTheDocument();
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
});
