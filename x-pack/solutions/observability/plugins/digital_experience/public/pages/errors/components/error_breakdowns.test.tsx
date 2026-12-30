/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, within } from '@testing-library/react';
import type { JsErrorDetails, JsErrorTraffic } from '../../../../common/types/errors';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { ErrorBreakdowns } from './error_breakdowns';

const mockUiSettings = createUiSettingsMock();
jest.mock('../../../hooks/use_kibana_services', () => ({
  useKibanaServices: () => ({ uiSettings: mockUiSettings }),
}));

const firstSeen = '2026-12-13T20:10:00.000Z';
const traffic: JsErrorTraffic = {
  pageViews: 2000,
  browsers: [
    { name: 'Firefox', pageViews: 1200 },
    { name: 'Chrome', pageViews: 400 },
  ],
  versions: [{ name: '1.5.0', count: 60, pageViews: 500, firstSeen }],
};
const details: JsErrorDetails = {
  browsers: [
    { name: 'Chrome', count: 50 },
    { name: 'Firefox', count: 40 },
  ],
  sampleSessions: [],
  traffic,
};

const renderBreakdowns = (data: JsErrorDetails, count = 100) =>
  render(<ErrorBreakdowns details={data} count={count} />, { wrapper: EuiProvider });

describe('ErrorBreakdowns', () => {
  it('compares named buckets with all group errors and all views, not just the displayed rows', () => {
    renderBreakdowns(details);
    expect(screen.getByTestId('digitalExperienceErrorGroupRate')).toHaveTextContent(
      'Errors per 100 page views: 5.0'
    );
    const browsers = within(screen.getByTestId('digitalExperienceErrorBrowsers'));
    expect(browsers.getByRole('heading', { name: 'Top browsers' })).toBeInTheDocument();
    expect(browsers.getByText('50 (50%)')).toBeInTheDocument();
    expect(browsers.getByText('400 (20%)')).toBeInTheDocument();
    expect(browsers.getByText('12.5')).toBeInTheDocument();
    expect(
      browsers.getByText(/Chrome accounted for 50% .* and 20% of page views/)
    ).toBeInTheDocument();
    const versions = within(screen.getByTestId('digitalExperienceErrorVersions'));
    expect(versions.getByText('Dec 13, 2026 @ 20:10:00.000')).toBeInTheDocument();
    expect(versions.getByText('12.0')).toBeInTheDocument();
    expect(
      versions.getByText(/1.5.0 accounted for 60% .* and 25% of page views/)
    ).toBeInTheDocument();
  });

  it('keeps browser shares without traffic or version data', () => {
    renderBreakdowns({ ...details, traffic: undefined });
    expect(screen.getByTestId('digitalExperienceErrorBrowsers')).toHaveTextContent('50%');
    expect(screen.queryByTestId('digitalExperienceErrorVersions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceErrorGroupRate')).not.toBeInTheDocument();
  });

  it('keeps first occurrence and counts when page views lack version metadata', () => {
    renderBreakdowns({
      ...details,
      traffic: { ...traffic, versions: [{ name: '1.4.2', firstSeen, count: 70, pageViews: 0 }] },
    });
    const versions = within(screen.getByTestId('digitalExperienceErrorVersions'));
    expect(versions.getByText('70 (70%)')).toBeInTheDocument();
    expect(versions.getByText('Dec 13, 2026 @ 20:10:00.000')).toBeInTheDocument();
    expect(versions.queryByText(/views/i)).not.toBeInTheDocument();
  });

  it.each([
    { count: 12, errors: 10, views: 100 },
    { count: 100, errors: 80, views: 9 },
    { count: 100, errors: 1, views: 300 },
  ])('omits comparisons for small samples: %p', ({ count, errors, views }) => {
    renderBreakdowns(
      {
        sampleSessions: [],
        browsers: [{ name: 'Chrome', count: errors }],
        traffic: {
          pageViews: 1000,
          browsers: [{ name: 'Chrome', pageViews: views }],
          versions: [],
        },
      },
      count
    );
    expect(screen.getByTestId('digitalExperienceErrorBrowsers')).not.toHaveTextContent(/views/i);
  });

  it('does not highlight small gaps or round tiny nonzero rates to zero', () => {
    renderBreakdowns({
      ...details,
      browsers: [{ name: 'Firefox', count: 55 }],
      traffic: {
        pageViews: 5_000_000,
        browsers: [{ name: 'Firefox', pageViews: 2_500_000 }],
        versions: [],
      },
    });
    expect(screen.getByTestId('digitalExperienceErrorGroupRate')).toHaveTextContent('<0.01');
    expect(screen.queryByText(/accounted for/)).not.toBeInTheDocument();
  });
});
