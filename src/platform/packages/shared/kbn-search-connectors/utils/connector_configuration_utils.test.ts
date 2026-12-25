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
import { configViewToConfigValues } from '../components/configuration/connector_configuration_form';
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

  describe('stream discovery fields', () => {
    const serviceField = (label: string, order: number, value: string) => ({
      default_value: null,
      depends_on: [],
      display: 'textarea',
      label,
      options: [],
      order,
      required: false,
      sensitive: false,
      tooltip: null,
      type: 'str',
      ui_restrictions: ['advanced'],
      validations: [],
      value,
    });
    const configuration = {
      ...withValues({ dead_letter_enabled: true }),
      discovered_streams: serviceField('Discovered streams', 1100, '{"streams": []}'),
      discovery_requested_at: serviceField(
        'Discovery requested at',
        1102,
        '2026-12-17T10:00:00.000Z'
      ),
      stream_selection: serviceField(
        'Stream selection',
        1101,
        '[{"name":"table:public.orders","sync_mode":"streaming","cursor_field":null}]'
      ),
    } as unknown as ConnectorConfiguration;

    it.each([true, false])('are not part of the form (native: %s)', (isNative) => {
      const view = sortAndFilterConnectorConfiguration(configuration, isNative);
      const shown = [...keys(view.unCategorizedItems), ...keys(view.advancedConfigurations)];

      expect(shown).not.toContain('discovered_streams');
      expect(shown).not.toContain('stream_selection');
      expect(shown).not.toContain('discovery_requested_at');
      expect(shown).toContain('dead_letter_retention');
    });

    it('are not sent when the form is saved, so Elasticsearch keeps their values', () => {
      const saved = configViewToConfigValues(
        sortAndFilterConnectorConfiguration(configuration, true)
      );

      expect(Object.keys(saved)).not.toEqual(
        expect.arrayContaining(['discovered_streams', 'stream_selection', 'discovery_requested_at'])
      );
      expect(saved).not.toHaveProperty('discovered_streams');
      expect(saved).not.toHaveProperty('stream_selection');
      expect(saved).not.toHaveProperty('discovery_requested_at');
      expect(saved).toEqual(
        expect.objectContaining({
          dead_letter_enabled: true,
          streaming_enabled: false,
          tables: '*',
        })
      );
    });
  });
});
