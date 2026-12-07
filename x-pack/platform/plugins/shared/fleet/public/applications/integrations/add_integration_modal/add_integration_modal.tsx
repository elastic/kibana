/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import { EmbeddedIntegrationsProvider } from '../embedded_provider';
import type { FleetAppServices } from '../embedded_provider';
import { Catalogue } from '../sections/epm/screens/catalogue';

import { addIntegrationModalSizeCss } from './modal_size';
import type { AddIntegrationModalProps } from './types';

export type AddIntegrationModalInternalProps = AddIntegrationModalProps & {
  services: FleetAppServices;
};

/** The Add integration modal: a catalogue of integrations rendered inside the host's page. */
export const AddIntegrationModal: React.FC<AddIntegrationModalInternalProps> = ({
  services,
  initialSearch,
  presetFilters,
  allowedDeploymentModes,
  onSelect,
  onClose,
}) => {
  const titleId = useGeneratedHtmlId({ prefix: 'fleetAddIntegrationModalTitle' });
  const euiThemeContext = useEuiTheme();

  return (
    <EuiModal
      aria-labelledby={titleId}
      onClose={onClose}
      outsideClickCloses
      maxWidth={false}
      css={addIntegrationModalSizeCss(euiThemeContext)}
      data-test-subj="fleetAddIntegrationModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          <FormattedMessage
            id="xpack.fleet.addIntegrationModal.title"
            defaultMessage="Add integration"
          />
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EmbeddedIntegrationsProvider services={services}>
          <Catalogue
            initialSearch={initialSearch}
            presetFilters={presetFilters}
            allowedDeploymentModes={allowedDeploymentModes}
            onSelect={onSelect}
          />
        </EmbeddedIntegrationsProvider>
      </EuiModalBody>
    </EuiModal>
  );
};
