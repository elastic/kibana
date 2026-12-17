/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '../../../utils/testing/rtl_helpers';
import { FormProvider, useForm } from 'react-hook-form';
import { useSyntheticsSettingsContext } from '../../../contexts';
import { Disclaimer } from './disclaimer';
import type { MonitorServiceLocation } from '../types';
import { ConfigKey } from '../types';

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

const managedLocation = {
  label: 'US Central',
  id: 'us_central',
  geo: {
    lat: 1,
    lon: 1,
  },
  url: 'url',
  isServiceManaged: true,
};

const otherManagedLocation = { ...managedLocation, id: 'us_east', label: 'US East' };

const DisclaimerForm = ({
  locations,
  ...props
}: React.ComponentProps<typeof Disclaimer> & { locations: MonitorServiceLocation[] }) => {
  const methods = useForm({ defaultValues: { [ConfigKey.LOCATIONS]: locations } });

  return (
    <FormProvider {...methods}>
      <Disclaimer {...props} />
    </FormProvider>
  );
};

describe('<Disclaimer />', () => {
  const billingWarning = 'Elastic managed locations may incur additional charges';
  const consentNotice = /You consent/;

  beforeEach(() => {
    (useSyntheticsSettingsContext as jest.Mock).mockReturnValue({ isServerless: false });
  });

  it('shows the billing warning and data transfer notice for a new monitor with a managed location', () => {
    const { getByRole, getByText } = render(
      <DisclaimerForm readOnly={false} locations={[managedLocation]} />
    );

    expect(getByText(billingWarning)).toBeInTheDocument();
    expect(getByRole('status')).toHaveTextContent(billingWarning);
    expect(getByText(consentNotice)).toBeInTheDocument();
    expect(getByText(/View Synthetics billing details/).closest('a')).toHaveAttribute(
      'href',
      'https://docs.elastic.co/hosted-billing'
    );
  });

  it('links to Serverless billing details in Serverless', () => {
    (useSyntheticsSettingsContext as jest.Mock).mockReturnValue({ isServerless: true });
    const { getByText } = render(<DisclaimerForm readOnly={false} locations={[managedLocation]} />);

    expect(getByText(/View Synthetics billing details/).closest('a')).toHaveAttribute(
      'href',
      'https://docs.elastic.co/serverless-billing'
    );
  });

  it('does not show either disclaimer for private locations', () => {
    const { queryByText } = render(
      <DisclaimerForm
        readOnly={false}
        locations={[{ ...managedLocation, isServiceManaged: false }]}
      />
    );

    expect(queryByText(billingWarning)).not.toBeInTheDocument();
    expect(queryByText(consentNotice)).not.toBeInTheDocument();
  });

  it('shows the consent notice without a billing warning when the managed location was saved', () => {
    const { getByText, queryByText } = render(
      <DisclaimerForm
        readOnly={false}
        locations={[{ ...managedLocation, label: 'Updated label' }]}
        savedLocations={[managedLocation]}
      />
    );

    expect(queryByText(billingWarning)).not.toBeInTheDocument();
    expect(getByText(consentNotice)).toBeInTheDocument();
  });

  it('shows the billing warning when an edit adds another managed location', () => {
    const { getByText } = render(
      <DisclaimerForm
        readOnly={false}
        locations={[managedLocation, otherManagedLocation]}
        savedLocations={[managedLocation]}
      />
    );

    expect(getByText(billingWarning)).toBeInTheDocument();
  });

  it('shows the consent notice without a billing warning for a read-only monitor', () => {
    const { getByText, queryByText } = render(
      <DisclaimerForm readOnly locations={[managedLocation]} />
    );

    expect(queryByText(billingWarning)).not.toBeInTheDocument();
    expect(getByText(consentNotice)).toBeInTheDocument();
  });
});
