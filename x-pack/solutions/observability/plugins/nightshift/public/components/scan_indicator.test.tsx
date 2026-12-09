/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibana } from '../hooks/use_kibana';
import { makeConnectorScans, makeScan } from '../data/source_scan/test_utils';
import { useScans } from '../data/source_scan/use_scans';
import { ScanIndicator } from './scan_indicator';

jest.mock('../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
const mockStop = jest.fn();
const mockStart = jest.fn();
jest.mock('../data/source_scan/use_scans', () => ({
  useScans: jest.fn(),
  useStopScan: () => ({ stop: mockStop }),
  useStartScan: () => ({ start: mockStart }),
}));

const setup = (
  scans: ReturnType<typeof makeScan>[],
  flags: { anyRunning?: boolean; anyFailedRecently?: boolean }
) => {
  (useKibana as jest.Mock).mockReturnValue({
    services: {
      application: {
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
      },
    },
  });
  (useScans as jest.Mock).mockReturnValue({
    connectors: scans.map((s) => makeConnectorScans(s)),
    anyRunning: false,
    anyFailedRecently: false,
    ...flags,
  });
  return render(
    <I18nProvider>
      <ScanIndicator />
    </I18nProvider>
  );
};

describe('ScanIndicator', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders nothing when idle', () => {
    const { container } = setup([makeScan()], {});
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the running count and lets the person stop the scan from the popover', () => {
    const running = makeScan({ state: 'running', counts: { repos: 120 } });
    setup([running], { anyRunning: true });
    expect(screen.getByTestId('nightshiftScanIndicator')).toHaveTextContent('1 scan running');
    fireEvent.click(screen.getByTestId('nightshiftScanIndicator'));
    expect(screen.getByTestId('nightshiftScanIndicatorPopover')).toHaveTextContent('GitHub');
    fireEvent.click(screen.getByTestId('nightshiftScanIndicatorStop-gh'));
    expect(mockStop).toHaveBeenCalledWith(running);
    expect(screen.getByTestId('nightshiftScanIndicatorSettings')).toHaveAttribute(
      'href',
      '/app/nightshift/settings'
    );
  });

  it('shows a warning for a failed scan with Retry', () => {
    setup([makeScan({ state: 'failed', error: 'Bad key' })], { anyFailedRecently: true });
    expect(screen.getByTestId('nightshiftScanIndicator')).toHaveTextContent(
      'A scan needs attention'
    );
    fireEvent.click(screen.getByTestId('nightshiftScanIndicator'));
    fireEvent.click(screen.getByTestId('nightshiftScanIndicatorRetry-gh'));
    expect(mockStart).toHaveBeenCalledWith('github', 'gh');
  });
});
