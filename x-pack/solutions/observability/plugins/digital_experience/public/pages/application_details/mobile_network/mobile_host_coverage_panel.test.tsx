/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { MobileHostCoverageResponse } from '../../../../common/types/network';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { MobileHostCoveragePanel } from './mobile_host_coverage_panel';

jest.mock('../../../hooks/use_kibana_services');

const COVERAGE: MobileHostCoverageResponse = {
  isTruncated: false,
  hosts: [
    { host: 'api.shop.test', checked: 8, reached: 6, unchecked: 0 },
    { host: 'cdn.vendor.test', checked: 5, reached: 0, unchecked: 2 },
  ],
};

const renderPanel = (props: Partial<React.ComponentProps<typeof MobileHostCoveragePanel>> = {}) =>
  render(
    <MobileHostCoveragePanel coverage={COVERAGE} isLoading={false} hasError={false} {...props} />,
    { wrapper: EuiProvider }
  );

describe('MobileHostCoveragePanel', () => {
  beforeEach(() => {
    jest.mocked(useKibanaServices).mockReturnValue({
      uiSettings: createUiSettingsMock(),
    } as unknown as ReturnType<typeof useKibanaServices>);
  });

  it('lists the share of the traces of each host that have backend spans', () => {
    renderPanel();

    const panel = screen.getByTestId('digitalExperienceMobileHostCoverage');
    expect(panel).toHaveTextContent('Traces with backend spans, by request host');
    const api = within(panel)
      .getAllByRole('row')
      .find((row) => row.textContent?.includes('api.shop.test'));
    expect(api).toHaveTextContent('75%');
    expect(api).toHaveTextContent('6');
    expect(api).toHaveTextContent('8');
  });

  it('says an app sends the trace context only to the hosts it is set up for, not the browser CORS', () => {
    renderPanel();

    const panel = screen.getByTestId('digitalExperienceMobileHostCoverage');
    expect(panel).toHaveTextContent(
      'sends the trace context only to the hosts its SDK is set up for'
    );
    // A host has traces without backend spans: what to check, for an app.
    expect(panel).toHaveTextContent('Check that the app sends the trace context to this host');
    expect(panel).not.toHaveTextContent('CORS');
    expect(panel).not.toHaveTextContent('traceparent');
    expect(panel).toHaveTextContent('Some traces could not be checked');
  });

  it('says the counts are cut short when the app has more traces than are read', () => {
    renderPanel({ coverage: { ...COVERAGE, isTruncated: true } });

    expect(screen.getByTestId('digitalExperienceMobileHostCoverage')).toHaveTextContent(
      'The counts are of the first 10,000 trace and host pairs'
    );
  });

  it('shows a progress bar while loading, an error that leaves the tables alone, and nothing without hosts', () => {
    const { rerender } = renderPanel({ isLoading: true });
    expect(screen.getByTestId('digitalExperienceMobileHostCoverageLoading')).toBeInTheDocument();

    rerender(<MobileHostCoveragePanel coverage={undefined} isLoading={false} hasError />);
    expect(screen.getByTestId('digitalExperienceMobileHostCoverageError')).toHaveTextContent(
      'Backend coverage is unavailable. Refresh to try again.'
    );

    rerender(
      <MobileHostCoveragePanel
        coverage={{ hosts: [], isTruncated: false }}
        isLoading={false}
        hasError={false}
      />
    );
    expect(screen.queryByTestId('digitalExperienceMobileHostCoverage')).not.toBeInTheDocument();
  });
});
