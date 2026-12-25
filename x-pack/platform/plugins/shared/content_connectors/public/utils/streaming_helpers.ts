/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Connector } from '@kbn/search-connectors';
import {
  DEAD_LETTER_ENABLED_FIELD,
  STREAMING_ENABLED_FIELD,
  isConfigEntry,
} from '@kbn/search-connectors';

const configEntry = (connector: Pick<Connector, 'configuration'>, field: string) => {
  const entry = connector.configuration?.[field];
  return entry && isConfigEntry(entry) ? entry : undefined;
};

export const hasStreamingConfiguration = (connector: Pick<Connector, 'configuration'>): boolean =>
  Boolean(
    configEntry(connector, STREAMING_ENABLED_FIELD) ||
    configEntry(connector, DEAD_LETTER_ENABLED_FIELD)
  );

export const hasDeadLetterConfiguration = (connector: Pick<Connector, 'configuration'>): boolean =>
  Boolean(configEntry(connector, DEAD_LETTER_ENABLED_FIELD));

export const isStreamingEnabled = (connector: Pick<Connector, 'configuration'>): boolean =>
  configEntry(connector, STREAMING_ENABLED_FIELD)?.value === true;
