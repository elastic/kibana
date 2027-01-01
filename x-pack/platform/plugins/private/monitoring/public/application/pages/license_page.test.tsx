/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PropsWithChildren } from 'react';
import React from 'react';
import { screen } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { LicensePage } from './license_page';
import type { PageTemplateProps } from './page_template';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  ...jest.requireActual('@kbn/kibana-react-plugin/public'),
  useKibana: jest.fn(),
}));

// only keeps the part of the real template this page relies on: load the data, then render
jest.mock('./page_template', () => ({
  PageTemplate: ({ getPageData, children }: PropsWithChildren<PageTemplateProps>) => {
    // a mock factory cannot close over the file's imports
    const { useEffect, useState } = jest.requireActual('react');
    const [loaded, setLoaded] = useState(false);
    useEffect(() => {
      getPageData?.().then(() => setLoaded(true));
    }, [getPageData]);
    return loaded ? <div data-test-subj="pageLoaded">{children}</div> : null;
  },
}));

// the components barrel pulls in the jQuery charts, which do not load under Jest
jest.mock('../../components', () => jest.requireActual('../../components/license'));

jest.mock('../hooks/use_monitoring_time', () => ({
  useMonitoringTimeContainerContext: () => ({ setIsDisabled: jest.fn() }),
}));

jest.mock('../../legacy_shims', () => ({
  Legacy: { shims: { getBasePath: () => '' } },
}));

const fetch = jest.fn();

// a stable reference, so that the page does not refetch on every render
const services = {
  http: { fetch },
  uiSettings: { get: () => 'UTC' },
  data: {
    query: {
      timefilter: {
        timefilter: {
          getBounds: () => ({
            min: new Date('2023-01-01T00:00:00.000Z'),
            max: new Date('2023-01-02T00:00:00.000Z'),
          }),
        },
      },
    },
  },
};

const renderWithLicense = async (expiryDateInMillis?: number) => {
  fetch.mockResolvedValue([
    {
      cluster_uuid: 'test-cluster',
      isPrimary: true,
      license: { status: 'active', type: 'trial', expiry_date_in_millis: expiryDateInMillis },
    },
  ]);
  renderWithI18n(<LicensePage />);
  await screen.findByTestId('pageLoaded');
};

describe('LicensePage', () => {
  beforeEach(() => {
    jest.mocked(useKibana).mockReturnValue({ services } as unknown as ReturnType<typeof useKibana>);
  });

  it('shows the expiration date from expiry_date_in_millis', async () => {
    await renderWithLicense(Date.parse('2100-04-15T12:00:00.000Z'));

    expect(screen.getByTestId('licenseText')).toHaveTextContent('Your Trial license is active');
    expect(screen.getByTestId('licenseSubText')).toHaveTextContent(
      'Your license will expire on April 15, 2100'
    );
  });

  it('shows that a license without an expiration date never expires', async () => {
    await renderWithLicense(undefined);

    expect(screen.getByTestId('licenseSubText')).toHaveTextContent(
      'Your license will never expire.'
    );
  });

  it('shows an expired license as expired', async () => {
    await renderWithLicense(Date.parse('2020-02-15T12:00:00.000Z'));

    expect(screen.getByTestId('licenseText')).toHaveTextContent('Your Trial license has expired');
    expect(screen.getByTestId('licenseSubText')).toHaveTextContent(
      'Your license expired on February 15, 2020'
    );
  });

  it('renders no license when the request fails', async () => {
    fetch.mockRejectedValue(new Error('Network error'));
    renderWithI18n(<LicensePage />);
    await screen.findByTestId('pageLoaded');

    expect(screen.queryByTestId('licenseText')).not.toBeInTheDocument();
  });
});
