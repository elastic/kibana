/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '../../../utils/testing/rtl_helpers';
import * as formContext from 'react-hook-form';
import { useSyntheticsSettingsContext } from '../../../contexts';
import { Disclaimer } from './disclaimer';
import type { ServiceLocations } from '../types';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  ...jest.requireActual('@kbn/kibana-react-plugin/public'),
  useKibana: () => ({
    services: {
      docLinks: {
        links: {
          cloud: {
            syntheticsBillingDimensions: {
              cloudHosted: 'https://docs.elastic.co/hosted-billing',
              serverless: 'https://docs.elastic.co/serverless-billing',
            },
          },
        },
      },
    },
  }),
}));

jest.mock('../../../contexts', () => ({
  ...jest.requireActual('../../../contexts'),
  useSyntheticsSettingsContext: jest.fn(),
}));

export const mockLocation = {
  label: 'US Central',
  id: 'us_central',
  geo: {
    lat: 1,
    lon: 1,
  },
  url: 'url',
  isServiceManaged: true,
};
describe('<Disclaimer />', () => {
  beforeEach(() => {
    (useSyntheticsSettingsContext as jest.Mock).mockReturnValue({ isServerless: false });
    jest.spyOn(formContext, 'useFormContext').mockReturnValue({
      watch: () => [[mockLocation] as ServiceLocations],
    } as unknown as formContext.UseFormReturn);
  });

  it('shows the billing warning and data transfer disclaimer for a service-managed location', () => {
    const { getByText } = render(<Disclaimer />);

    expect(getByText(/Elastic managed locations may incur additional charges/)).toBeInTheDocument();
    expect(getByText(/You consent/)).toBeInTheDocument();
    expect(getByText(/View Synthetics billing details/).closest('a')).toHaveAttribute(
      'href',
      'https://docs.elastic.co/hosted-billing'
    );
  });

  it('links to Serverless billing details in Serverless', () => {
    (useSyntheticsSettingsContext as jest.Mock).mockReturnValue({ isServerless: true });
    const { getByText } = render(<Disclaimer />);

    expect(getByText(/View Synthetics billing details/).closest('a')).toHaveAttribute(
      'href',
      'https://docs.elastic.co/serverless-billing'
    );
  });

  it('does not show either disclaimer for private locations', () => {
    jest.spyOn(formContext, 'useFormContext').mockReturnValue({
      watch: () => [[{ ...mockLocation, isServiceManaged: false }] as ServiceLocations],
    } as unknown as formContext.UseFormReturn);
    const { queryByText } = render(<Disclaimer />);

    expect(queryByText(/Elastic managed locations may incur additional charges/)).toBeNull();
    expect(queryByText(/You consent/)).not.toBeInTheDocument();
  });
});
