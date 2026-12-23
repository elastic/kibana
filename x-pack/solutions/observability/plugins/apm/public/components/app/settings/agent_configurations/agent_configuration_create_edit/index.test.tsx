/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { FETCH_STATUS } from '../../../../../hooks/use_fetcher';
import { useHasApmData } from '../../../../routing/templates/apm_main_template/use_has_apm_data';
import { AgentConfigurationCreateEdit } from '.';

jest.mock('../../../../routing/templates/apm_main_template/use_has_apm_data');
jest.mock('./service_page/service_page', () => ({
  ServicePage: () => <div data-test-subj="servicePage" />,
}));
jest.mock('./settings_page/settings_page', () => ({
  SettingsPage: () => <div data-test-subj="settingsPage" />,
}));

const NO_DATA_CALLOUT = 'apmAgentConfigurationNoDataCallout';

const mockHasApmData = (hasApmData: boolean | undefined) =>
  jest.mocked(useHasApmData).mockReturnValue({ hasApmData, isCheckingApmData: false });

const renderCreateEdit = (props: ComponentProps<typeof AgentConfigurationCreateEdit>) =>
  render(
    <IntlProvider locale="en">
      <MemoryRouter>
        <AgentConfigurationCreateEdit {...props} />
      </MemoryRouter>
    </IntlProvider>
  );

describe('AgentConfigurationCreateEdit', () => {
  it('explains what the configuration will apply to when there is no APM data', () => {
    mockHasApmData(false);
    renderCreateEdit({ pageStep: 'choose-service-step' });

    expect(screen.getByTestId(NO_DATA_CALLOUT)).toHaveTextContent(
      'This configuration will apply to any matching agent that connects later'
    );
    expect(screen.getByTestId('servicePage')).toBeInTheDocument();
  });

  it.each([
    ['there is APM data', true],
    ['we do not know if there is APM data', undefined],
  ])('does not show the callout when %s', (_, hasApmData) => {
    mockHasApmData(hasApmData);
    renderCreateEdit({ pageStep: 'choose-service-step' });

    expect(screen.queryByTestId(NO_DATA_CALLOUT)).not.toBeInTheDocument();
  });

  it('does not show the callout when editing an existing configuration', () => {
    mockHasApmData(false);
    renderCreateEdit({
      pageStep: 'choose-settings-step',
      existingConfigResult: {
        status: FETCH_STATUS.SUCCESS,
        data: {
          service: { name: 'opbeans-java', environment: 'production' },
          settings: {},
          '@timestamp': 0,
          etag: 'etag',
        },
      },
    });

    expect(screen.getByTestId('settingsPage')).toBeInTheDocument();
    expect(screen.queryByTestId(NO_DATA_CALLOUT)).not.toBeInTheDocument();
  });
});
