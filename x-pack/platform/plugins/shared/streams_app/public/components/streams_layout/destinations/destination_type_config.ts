/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { REMOTE_ELASTICSEARCH_TYPE, type DestinationSignal, type DestinationType } from './types';

export const LOCAL_ELASTICSEARCH_LABEL = i18n.translate(
  'xpack.streams.destinations.localElasticsearchTypeLabel',
  { defaultMessage: 'Local Elasticsearch' }
);

export const REMOTE_ELASTICSEARCH_LABEL = i18n.translate(
  'xpack.streams.destinations.remoteElasticsearchLabel',
  { defaultMessage: 'Remote Elasticsearch' }
);

export const AMAZON_S3_LABEL = i18n.translate('xpack.streams.destinations.s3TypeLabel', {
  defaultMessage: 'Amazon S3',
});

const DESTINATION_TYPE_LABELS: Record<DestinationType, string> = {
  elasticsearch: LOCAL_ELASTICSEARCH_LABEL,
  [REMOTE_ELASTICSEARCH_TYPE]: REMOTE_ELASTICSEARCH_LABEL,
  s3: AMAZON_S3_LABEL,
};

export const getDestinationTypeLabel = (type: DestinationType): string =>
  DESTINATION_TYPE_LABELS[type];

/**
 * The icon of each destination type, wherever the type is shown: the provider list of the create
 * form and the nodes of the Map. A new type, such as another storage provider, must add its own.
 */
const DESTINATION_TYPE_ICONS: Record<DestinationType, IconType> = {
  elasticsearch: 'database',
  [REMOTE_ELASTICSEARCH_TYPE]: 'database',
  s3: 'logoAWS',
};

export const getDestinationTypeIcon = (type: DestinationType): IconType =>
  DESTINATION_TYPE_ICONS[type];

export const DESTINATION_AUTO_MODE_LABEL = i18n.translate(
  'xpack.streams.destinations.autoModeLabel',
  { defaultMessage: 'Auto (default)' }
);

export const WRITING_MODE_STEP_TITLE = i18n.translate(
  'xpack.streams.destinations.writingModeStepTitle',
  { defaultMessage: 'How should its documents be written?' }
);

export const DESTINATION_FIXED_INDEX_MODE_LABEL = i18n.translate(
  'xpack.streams.destinations.fixedIndexModeLabel',
  { defaultMessage: 'Fixed index per signal' }
);

export const DESTINATION_SIGNAL_LABELS: Record<DestinationSignal, string> = {
  logs: i18n.translate('xpack.streams.destinations.logsSignalLabel', {
    defaultMessage: 'Logs',
  }),
  metrics: i18n.translate('xpack.streams.destinations.metricsSignalLabel', {
    defaultMessage: 'Metrics',
  }),
  traces: i18n.translate('xpack.streams.destinations.tracesSignalLabel', {
    defaultMessage: 'Traces',
  }),
  docs: i18n.translate('xpack.streams.destinations.docsSignalLabel', {
    defaultMessage: 'Documents',
  }),
};

const isDestinationSignal = (signal: string): signal is DestinationSignal =>
  Object.hasOwn(DESTINATION_SIGNAL_LABELS, signal);

export const getSignalLabel = (signal: string): string =>
  isDestinationSignal(signal) ? DESTINATION_SIGNAL_LABELS[signal] : signal;
