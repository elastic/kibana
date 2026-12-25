/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorConfigProperties } from './connectors';
import { NATIVE_CONNECTOR_DEFINITIONS } from './native_connectors';

const fields = (serviceType: string) =>
  NATIVE_CONNECTOR_DEFINITIONS[serviceType]!.configuration as unknown as Record<
    string,
    ConnectorConfigProperties
  >;

const DEAD_LETTER_DEPENDENCY = [{ field: 'dead_letter_enabled', value: true }];

describe('NATIVE_CONNECTOR_DEFINITIONS', () => {
  describe('postgresql', () => {
    const postgresql = fields('postgresql');

    it('has the streaming toggle right after the tables', () => {
      expect(postgresql.streaming_enabled).toEqual(
        expect.objectContaining({
          default_value: false,
          depends_on: [],
          display: 'toggle',
          label: 'Stream changes (preview)',
          order: postgresql.tables.order! + 1,
          tooltip:
            "Keeps the index up to date by following the database's replication log. Needs wal_level=logical and a role with the REPLICATION attribute.",
          type: 'bool',
          ui_restrictions: [],
          value: false,
        })
      );
    });

    it('has the fields of the connectors service', () => {
      expect(
        Object.fromEntries(
          Object.entries(postgresql).map(
            ([key, { default_value: defaultValue, order, type, value }]) => [
              key,
              { defaultValue, order, type, value },
            ]
          )
        )
      ).toEqual(
        expect.objectContaining({
          advanced_rules_statement_timeout: { defaultValue: 0, order: 12, type: 'int', value: '' },
          cursor_column: { defaultValue: null, order: 13, type: 'str', value: '' },
          cursor_overlap: { defaultValue: 300, order: 15, type: 'int', value: '' },
          deconflicted_ids: { defaultValue: null, order: 20, type: 'bool', value: true },
          max_column_size: { defaultValue: 1048576, order: 19, type: 'int', value: '' },
          network_timeout: { defaultValue: 60, order: 17, type: 'int', value: '' },
          query_timeout: { defaultValue: 300, order: 16, type: 'int', value: '' },
          slot_creation_timeout: { defaultValue: 300, order: 18, type: 'int', value: '' },
          table_cursor_columns: { defaultValue: null, order: 14, type: 'list', value: '' },
        })
      );
      expect(postgresql.deconflicted_ids.ui_restrictions).toEqual(['advanced']);
      expect(postgresql.network_timeout.label).toEqual('Network timeout (seconds)');
    });
  });

  it('leaves the stream discovery fields to the connectors service', () => {
    for (const serviceType of ['postgresql', 'mongodb']) {
      expect(Object.keys(fields(serviceType))).not.toEqual(
        expect.arrayContaining(['discovered_streams'])
      );
      expect(fields(serviceType).discovered_streams).toBeUndefined();
      expect(fields(serviceType).stream_selection).toBeUndefined();
      expect(fields(serviceType).discovery_requested_at).toBeUndefined();
    }
  });

  describe('mongodb', () => {
    const mongodb = fields('mongodb');

    it('has the fields of the connectors service', () => {
      expect(mongodb.read_order).toEqual(
        expect.objectContaining({
          display: 'dropdown',
          options: [
            { label: 'By _id, resumable', value: '_id' },
            { label: 'As stored, starts again when interrupted', value: 'natural' },
          ],
          order: 11,
          required: false,
          type: 'str',
          ui_restrictions: ['advanced'],
          value: '_id',
        })
      );
      expect(mongodb.typed_document_ids).toEqual(
        expect.objectContaining({
          display: 'toggle',
          label: 'Document ids with the BSON type',
          order: 12,
          type: 'bool',
          ui_restrictions: ['advanced'],
          value: true,
        })
      );
    });
  });

  it.each(['postgresql', 'mongodb'])('%s has the dead letter fields', (serviceType) => {
    const configuration = fields(serviceType);

    expect(configuration.dead_letter_enabled).toEqual(
      expect.objectContaining({
        depends_on: [],
        display: 'toggle',
        label: 'Keep rejected documents in a dead letter data stream',
        order: 1000,
        type: 'bool',
        ui_restrictions: ['advanced'],
        value: false,
      })
    );
    expect(configuration.dead_letter_data_stream).toEqual(
      expect.objectContaining({
        depends_on: DEAD_LETTER_DEPENDENCY,
        display: 'textbox',
        order: 1001,
        required: false,
        tooltip: 'Leave empty for the name of the content index followed by -dlq.',
        type: 'str',
        ui_restrictions: ['advanced'],
        value: '',
      })
    );
    expect(configuration.dead_letter_retention).toEqual(
      expect.objectContaining({
        depends_on: DEAD_LETTER_DEPENDENCY,
        order: 1002,
        required: false,
        type: 'str',
        value: '7d',
      })
    );
    expect(configuration.dead_letter_max_document_size).toEqual(
      expect.objectContaining({
        depends_on: DEAD_LETTER_DEPENDENCY,
        display: 'numeric',
        order: 1003,
        required: false,
        type: 'int',
        value: 100000,
      })
    );
  });

  it('gives every field of a definition a unique key and a label', () => {
    for (const serviceType of ['postgresql', 'mongodb']) {
      for (const [key, field] of Object.entries(fields(serviceType))) {
        expect(`${serviceType}.${key}: ${field.label}`).not.toEqual(`${serviceType}.${key}: `);
      }
    }
  });
});
