/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Connector, ConnectorConfigProperties, ConnectorConfiguration } from '../types';

export const DEAD_LETTER_ENABLED_FIELD = 'dead_letter_enabled';
export const DEAD_LETTER_DATA_STREAM_FIELD = 'dead_letter_data_stream';
export const DEAD_LETTER_RETENTION_FIELD = 'dead_letter_retention';
export const DEAD_LETTER_DEFAULT_NAME_SUFFIX = '-dlq';
export const DEAD_LETTER_DEFAULT_RETENTION = '7d';
export const DEAD_LETTER_TEMPLATE_PREFIX = 'connectors-dlq-';
export const ELASTIC_MANAGED_INDEX_PREFIX = 'content-';

const fieldValue = (configuration: ConnectorConfiguration | null | undefined, field: string) =>
  (configuration?.[field] as ConnectorConfigProperties | null | undefined)?.value;

export interface DeadLetterSettings {
  dataStream: string;
  retention: string;
}

export const getDeadLetterSettings = (
  connector: Pick<Connector, 'configuration' | 'index_name'>
): DeadLetterSettings | undefined => {
  if (fieldValue(connector.configuration, DEAD_LETTER_ENABLED_FIELD) !== true) {
    return undefined;
  }
  const configuredName = String(
    fieldValue(connector.configuration, DEAD_LETTER_DATA_STREAM_FIELD) ?? ''
  ).trim();
  const dataStream =
    configuredName ||
    (connector.index_name ? `${connector.index_name}${DEAD_LETTER_DEFAULT_NAME_SUFFIX}` : '');
  if (!dataStream) {
    return undefined;
  }
  const retention = String(
    fieldValue(connector.configuration, DEAD_LETTER_RETENTION_FIELD) ?? ''
  ).trim();
  return { dataStream, retention: retention || DEAD_LETTER_DEFAULT_RETENTION };
};

export const getDeadLetterTemplateName = (dataStream: string): string =>
  `${DEAD_LETTER_TEMPLATE_PREFIX}${dataStream}`;

export const isOutsideElasticManagedPrefix = (dataStream: string): boolean =>
  !dataStream.startsWith(ELASTIC_MANAGED_INDEX_PREFIX);
