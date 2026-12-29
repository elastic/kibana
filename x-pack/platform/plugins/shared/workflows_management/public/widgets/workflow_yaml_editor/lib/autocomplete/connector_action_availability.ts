/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { getHollowBadgeHtml } from '../get_stability_note';

export const UNAVAILABLE_CONNECTOR_ACTION_LABEL = i18n.translate(
  'workflows.workflowYamlEditor.autocomplete.connectorActionUnavailableLabel',
  {
    defaultMessage: 'Unavailable',
  }
);

export const getUnavailableConnectorActionMessage = (connectorName: string): string =>
  i18n.translate('workflows.workflowYamlEditor.autocomplete.connectorActionUnavailableMessage', {
    defaultMessage:
      'This action is not available for connector "{connectorName}" with its current credentials.',
    values: { connectorName },
  });

export const getUnavailableConnectorActionBadgeHtml = (): string =>
  getHollowBadgeHtml(UNAVAILABLE_CONNECTOR_ACTION_LABEL);
