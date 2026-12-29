/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { IntegrationSectionId } from './group_integrations';

export const MODAL_TITLE = i18n.translate('xpack.alertzero.addData.modalTitle', {
  defaultMessage: 'Add data',
});

export const INTEGRATIONS_TITLE = i18n.translate('xpack.alertzero.addData.integrationsTitle', {
  defaultMessage: 'Integrations',
});

export const INTEGRATIONS_DESCRIPTION = i18n.translate(
  'xpack.alertzero.addData.integrationsDescription',
  {
    defaultMessage:
      'Pre-built integrations for your infrastructure and services. Includes dashboards, alerts, and more.',
  }
);

export const SEARCH_PLACEHOLDER = i18n.translate('xpack.alertzero.addData.searchPlaceholder', {
  defaultMessage: 'Search integrations',
});

export const SECTION_TITLES: Readonly<Record<IntegrationSectionId, string>> = {
  cloud: i18n.translate('xpack.alertzero.addData.section.cloud', { defaultMessage: 'Cloud' }),
  endpoint: i18n.translate('xpack.alertzero.addData.section.endpoint', {
    defaultMessage: 'Endpoint',
  }),
  identity: i18n.translate('xpack.alertzero.addData.section.identity', {
    defaultMessage: 'Identity',
  }),
  network: i18n.translate('xpack.alertzero.addData.section.network', {
    defaultMessage: 'Network',
  }),
};

export const MORE_INTEGRATIONS_TITLE = i18n.translate(
  'xpack.alertzero.addData.moreIntegrationsTitle',
  { defaultMessage: 'More integrations' }
);

export const BROWSE_ALL = i18n.translate('xpack.alertzero.addData.browseAll', {
  defaultMessage: 'Browse all',
});

export const BROWSE_ALL_ARIA_LABEL = i18n.translate('xpack.alertzero.addData.browseAllAriaLabel', {
  defaultMessage: 'Browse all security integrations',
});

export const NO_RESULTS_TITLE = i18n.translate('xpack.alertzero.addData.noResultsTitle', {
  defaultMessage: 'No integrations found',
});

export const NO_RESULTS_BODY = i18n.translate('xpack.alertzero.addData.noResultsBody', {
  defaultMessage: 'Try a different search, or browse all integrations.',
});

export const LOAD_ERROR_TITLE = i18n.translate('xpack.alertzero.addData.loadErrorTitle', {
  defaultMessage: 'Unable to load integrations',
});

export const LOAD_ERROR_RETRY = i18n.translate('xpack.alertzero.addData.loadErrorRetry', {
  defaultMessage: 'Retry',
});

export const NO_ACCESS_MESSAGE = i18n.translate('xpack.alertzero.addData.noAccessMessage', {
  defaultMessage:
    "You don't have access to integrations. Ask your administrator to add data for you.",
});

export const CONNECT_TITLE = i18n.translate('xpack.alertzero.addData.connectTitle', {
  defaultMessage: 'Connect directly to the endpoint',
});

export const CONNECT_DESCRIPTION = i18n.translate('xpack.alertzero.addData.connectDescription', {
  defaultMessage: "Access your deployment's endpoints and API keys directly.",
});

export const CONNECT_LEARN_MORE = i18n.translate('xpack.alertzero.addData.connectLearnMore', {
  defaultMessage: 'Learn more',
});

export const CONNECT_TABS_ARIA_LABEL = i18n.translate(
  'xpack.alertzero.addData.connectTabsAriaLabel',
  { defaultMessage: 'Endpoint type' }
);

export const ENDPOINT_TYPES = Object.freeze({
  openTelemetry: i18n.translate('xpack.alertzero.addData.endpointType.openTelemetry', {
    defaultMessage: 'OpenTelemetry',
  }),
  elasticsearch: i18n.translate('xpack.alertzero.addData.endpointType.elasticsearch', {
    defaultMessage: 'Elasticsearch',
  }),
});

export const OPEN_API_KEYS = i18n.translate('xpack.alertzero.addData.openApiKeys', {
  defaultMessage: 'Open in API keys',
});

export const ENDPOINT_LABEL = i18n.translate('xpack.alertzero.addData.endpointLabel', {
  defaultMessage: 'Endpoint',
});

export const ENDPOINT_UNAVAILABLE = i18n.translate('xpack.alertzero.addData.endpointUnavailable', {
  defaultMessage: 'Not available for this deployment',
});

export const COPY_ENDPOINT = i18n.translate('xpack.alertzero.addData.copyEndpoint', {
  defaultMessage: 'Copy Endpoint to clipboard',
});

export const API_KEY_LABEL = i18n.translate('xpack.alertzero.addData.apiKeyLabel', {
  defaultMessage: 'API key',
});

export const NO_API_KEY = i18n.translate('xpack.alertzero.addData.noApiKey', {
  defaultMessage: 'No API key yet',
});

export const COPY_API_KEY = i18n.translate('xpack.alertzero.addData.copyApiKey', {
  defaultMessage: 'Copy API key to clipboard',
});

export const API_KEY_SHOWN_ONCE = i18n.translate('xpack.alertzero.addData.apiKeyShownOnce', {
  defaultMessage: 'Copy this key now. You will not be able to see it again.',
});

export const CREATE_KEY = i18n.translate('xpack.alertzero.addData.createKey', {
  defaultMessage: 'Create key',
});

export const CREATE_KEY_NO_PERMISSION = i18n.translate(
  'xpack.alertzero.addData.createKeyNoPermission',
  { defaultMessage: 'You need permission to manage API keys to create one.' }
);

export const CREATE_KEY_ERROR = i18n.translate('xpack.alertzero.addData.createKeyError', {
  defaultMessage: 'Unable to create an API key',
});

export const API_KEY_NAME = (date: string) =>
  i18n.translate('xpack.alertzero.addData.apiKeyName', {
    defaultMessage: 'AlertZero data {date}',
    values: { date },
  });
