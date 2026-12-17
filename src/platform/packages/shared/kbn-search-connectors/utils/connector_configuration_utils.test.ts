/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorConfiguration } from '..';
import { NATIVE_CONNECTOR_DEFINITIONS } from '../types/native_connectors';
import { sortAndFilterConnectorConfiguration } from './connector_configuration_utils';

const withValues = (values: Record<string, string | number | boolean>): ConnectorConfiguration => {
  const configuration = NATIVE_CONNECTOR_DEFINITIONS.postgresql!.configuration;
  return Object.fromEntries(
    Object.entries(configuration).map(([key, entry]) => [
      key,
      entry && key in values ? { ...entry, value: values[key] } : entry,
    ])
  ) as ConnectorConfiguration;
};

const keys = (entries: Array<{ key: string }>) => entries.map(({ key }) => key);

describe('sortAndFilterConnectorConfiguration', () => {
  it('returns nothing for a connector without configuration', () => {
    expect(
      sortAndFilterConnectorConfiguration(undefined as unknown as ConnectorConfiguration, true)
    ).toEqual({ advancedConfigurations: [], categories: [], unCategorizedItems: [] });
  });

  it('shows the streaming toggle of an Elastic managed PostgreSQL connector after the tables', () => {
    const { unCategorizedItems } = sortAndFilterConnectorConfiguration(withValues({}), true);

    expect(keys(unCategorizedItems)).toEqual([
      'host',
      'port',
      'username',
      'password',
      'database',
      'schema',
      'tables',
      'streaming_enabled',
      'ssl_enabled',
      'cursor_column',
      'table_cursor_columns',
    ]);
  });

  it.each([true, false])(
    'shows the advanced fields and hides the dead letter fields that depend on the toggle (native: %s)',
    (isNative) => {
      const { advancedConfigurations } = sortAndFilterConnectorConfiguration(
        withValues({}),
        isNative
      );

      expect(keys(advancedConfigurations)).toEqual([
        'fetch_size',
        'retry_count',
        'advanced_rules_statement_timeout',
        'cursor_overlap',
        'query_timeout',
        'network_timeout',
        'slot_creation_timeout',
        'max_column_size',
        'deconflicted_ids',
        'dead_letter_enabled',
      ]);
    }
  );

  it('shows the dead letter fields once the toggle is on', () => {
    const { advancedConfigurations } = sortAndFilterConnectorConfiguration(
      withValues({ dead_letter_enabled: true }),
      true
    );

    expect(keys(advancedConfigurations).slice(-4)).toEqual([
      'dead_letter_enabled',
      'dead_letter_data_stream',
      'dead_letter_retention',
      'dead_letter_max_document_size',
    ]);
  });
});
