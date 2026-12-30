/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { ALL_OPTION_VALUE } from '../../../../../../../common/agent_configuration/all_option';
import { ServicePage } from './service_page';

jest.mock('../../../../../../hooks/use_fetcher', () => ({
  ...jest.requireActual('../../../../../../hooks/use_fetcher'),
  useFetcher: () => ({ data: undefined, status: 'success' }),
}));
jest.mock('../../../../../../hooks/use_apm_router', () => ({
  useApmRouter: () => ({ link: (path: string) => path }),
}));
jest.mock('../../../../../shared/suggestions_select', () => ({
  SuggestionsSelect: () => <input data-test-subj="suggestionsSelect" />,
}));

const ALL_SERVICES_HELP_TEXT = 'apmServicePageAllServicesHelpText';

const renderServicePage = (serviceName: string) =>
  render(
    <IntlProvider locale="en">
      <ServicePage
        newConfig={{ service: { name: serviceName }, settings: {} }}
        setNewConfig={jest.fn()}
        onClickNext={jest.fn()}
      />
    </IntlProvider>
  );

describe('ServicePage', () => {
  it('warns under the service name field that "All" impacts all services', () => {
    renderServicePage(ALL_OPTION_VALUE);

    expect(screen.getByTestId(ALL_SERVICES_HELP_TEXT)).toHaveTextContent(
      'This configuration change will impact all services'
    );
  });

  it('does not show the warning for a specific service', () => {
    renderServicePage('opbeans-java');

    expect(screen.queryByTestId(ALL_SERVICES_HELP_TEXT)).not.toBeInTheDocument();
  });
});
