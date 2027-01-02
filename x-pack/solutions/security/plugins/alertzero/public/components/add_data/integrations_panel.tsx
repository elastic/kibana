/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { IntegrationsCatalog } from './integrations_catalog';
import * as i18n from './translations';

/** The integrations catalog in a bordered panel, headed for use inline on a page. */
export const IntegrationsPanel: React.FC = () => (
  <EuiPanel hasBorder hasShadow={false} paddingSize="l" data-test-subj="alertZeroIntegrationsPanel">
    <EuiTitle size="xs">
      <h2>{i18n.INTEGRATIONS_TITLE}</h2>
    </EuiTitle>
    <EuiSpacer size="xs" />
    <EuiText size="s" color="subdued">
      <p>{i18n.INTEGRATIONS_DESCRIPTION}</p>
    </EuiText>
    <EuiSpacer size="m" />
    <IntegrationsCatalog />
  </EuiPanel>
);
