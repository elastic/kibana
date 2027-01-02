/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { dynatraceAlert } from '@kbn/connector-topics';
import { i18n } from '@kbn/i18n';
import { v4 as uuidv4 } from 'uuid';
import { toConnectorSpecEvent, type ConnectorSpecEvents } from '../../connector_spec_events';
import { isRecord } from '../../lib/is_record';
import { DYNATRACE_ALERT_EVENT_KEY } from './constants';

const isPresent = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';

export const dynatraceEvents: ConnectorSpecEvents = {
  definitions: {
    [DYNATRACE_ALERT_EVENT_KEY]: toConnectorSpecEvent(dynatraceAlert, {
      title: i18n.translate('connectorSpecs.dynatrace.events.alert.title', {
        defaultMessage: 'Problem notification',
      }),
      description: i18n.translate('connectorSpecs.dynatrace.events.alert.description', {
        defaultMessage:
          'A Dynatrace problem notification webhook was accepted on the connector ingest URL.',
      }),
    }),
  },
  async handleEvents({ rawBody }) {
    // PID identifies the problem and State says whether it is open or resolved. Without both,
    // an Elastic alert cannot be created or recovered, so the notification is not emitted.
    if (!isRecord(rawBody) || !isPresent(rawBody.PID) || !isPresent(rawBody.State)) {
      return { type: 'emit', events: [] };
    }

    return {
      type: 'emit',
      events: [
        {
          eventId: dynatraceAlert.name,
          // Dynatrace problem notifications carry no delivery id.
          correlationKey: uuidv4(),
          payload: { body: rawBody },
        },
      ],
    };
  },
};
