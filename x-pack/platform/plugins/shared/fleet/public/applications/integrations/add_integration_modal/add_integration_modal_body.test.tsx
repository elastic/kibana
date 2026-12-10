/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { allowedExperimentalValues } from '../../../../common/experimental_features';
import { createConfigurationMock } from '../../../mock/plugin_configuration';
import { createStartServices } from '../../../mock/fleet_start_services';
import { ExperimentalFeaturesService } from '../../../services/experimental_features';
import type { FleetAppServices } from '../embedded_provider';

import { AddIntegrationModalBody } from './add_integration_modal_body';

const mockCatalogue = jest.fn();
jest.mock('../sections/epm/screens/catalogue', () => ({
  Catalogue: (props: unknown) => {
    mockCatalogue(props);
    return <div data-test-subj="catalogue" />;
  },
}));

describe('AddIntegrationModalBody', () => {
  const services: FleetAppServices = {
    startServices: createStartServices(),
    config: createConfigurationMock(),
    kibanaVersion: '9.4.0',
    extensions: {},
  };
  const onSelect = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    ExperimentalFeaturesService.init(allowedExperimentalValues);
  });

  it('renders the catalogue with the host options, inside Fleet services', () => {
    const hostHref = window.location.href;

    render(
      <I18nProvider>
        <AddIntegrationModalBody
          services={services}
          initialSearch="nginx"
          presetFilters={{ categories: ['web'] }}
          allowedDeploymentModes={['agentless']}
          onSelect={onSelect}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('catalogue')).toBeInTheDocument();
    expect(mockCatalogue).toHaveBeenCalledWith({
      initialSearch: 'nginx',
      presetFilters: { categories: ['web'] },
      allowedDeploymentModes: ['agentless'],
      onSelect,
    });
    expect(window.location.href).toBe(hostHref);
  });
});
