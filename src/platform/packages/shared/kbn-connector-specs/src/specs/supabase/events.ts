/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { supabaseRowDeleted, supabaseRowInserted, supabaseRowUpdated } from '@kbn/connector-topics';
import { i18n } from '@kbn/i18n';
import { v4 as uuidv4 } from 'uuid';
import { toConnectorSpecEvent, type ConnectorSpecEvents } from '../../connector_spec_events';

const definitions = {
  row_inserted: toConnectorSpecEvent(supabaseRowInserted, {
    title: i18n.translate('connectorSpecs.supabase.events.rowInserted.title', {
      defaultMessage: 'Row inserted',
    }),
    description: i18n.translate('connectorSpecs.supabase.events.rowInserted.description', {
      defaultMessage:
        'A database webhook reported an INSERT. The new row is in event.record, and the table in event.schema and event.table.',
    }),
  }),
  row_updated: toConnectorSpecEvent(supabaseRowUpdated, {
    title: i18n.translate('connectorSpecs.supabase.events.rowUpdated.title', {
      defaultMessage: 'Row updated',
    }),
    description: i18n.translate('connectorSpecs.supabase.events.rowUpdated.description', {
      defaultMessage:
        'A database webhook reported an UPDATE. The row after the change is in event.record, and the row before it in event.old_record.',
    }),
  }),
  row_deleted: toConnectorSpecEvent(supabaseRowDeleted, {
    title: i18n.translate('connectorSpecs.supabase.events.rowDeleted.title', {
      defaultMessage: 'Row deleted',
    }),
    description: i18n.translate('connectorSpecs.supabase.events.rowDeleted.description', {
      defaultMessage:
        'A database webhook reported a DELETE. The deleted row is in event.old_record.',
    }),
  }),
};

const eventKeyByType = {
  INSERT: 'row_inserted',
  UPDATE: 'row_updated',
  DELETE: 'row_deleted',
} as const satisfies Record<string, keyof typeof definitions>;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isRowChangeType = (value: unknown): value is keyof typeof eventKeyByType =>
  typeof value === 'string' && Object.hasOwn(eventKeyByType, value);

export const supabaseEvents: ConnectorSpecEvents = {
  definitions,
  async handleEvents({ rawBody }) {
    if (!isPlainObject(rawBody) || !isRowChangeType(rawBody.type)) {
      return { type: 'emit', events: [] };
    }

    const { type, schema, table, record, old_record: oldRecord } = rawBody;
    return {
      type: 'emit',
      events: [
        {
          eventId: definitions[eventKeyByType[type]].eventId,
          // Database webhook bodies carry no delivery or event id.
          correlationKey: uuidv4(),
          payload: { type, schema, table, record, old_record: oldRecord },
        },
      ],
    };
  },
};
