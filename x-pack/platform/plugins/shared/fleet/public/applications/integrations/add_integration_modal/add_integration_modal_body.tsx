/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { EmbeddedIntegrationsProvider } from '../embedded_provider';
import type { FleetAppServices } from '../embedded_provider';
import { Catalogue } from '../sections/epm/screens/catalogue';

import type { AddIntegrationModalProps } from './types';

export type AddIntegrationModalBodyProps = Omit<AddIntegrationModalProps, 'onClose'> & {
  services: FleetAppServices;
};

/**
 * The content of the Add integration modal: a catalogue of integrations inside Fleet's services.
 * The modal frame lives in Fleet's page-load bundle, which loads this from the Integrations app
 * chunk on first render.
 */
export const AddIntegrationModalBody: React.FC<AddIntegrationModalBodyProps> = ({
  services,
  initialSearch,
  presetFilters,
  allowedDeploymentModes,
  onSelect,
}) => (
  <EmbeddedIntegrationsProvider services={services}>
    <Catalogue
      initialSearch={initialSearch}
      presetFilters={presetFilters}
      allowedDeploymentModes={allowedDeploymentModes}
      onSelect={onSelect}
    />
  </EmbeddedIntegrationsProvider>
);
