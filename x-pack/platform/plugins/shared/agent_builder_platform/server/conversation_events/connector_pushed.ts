/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationEventTypeDefinition } from '@kbn/agent-builder-server';
import { CONNECTOR_PUSHED_EVENT_TYPE } from '@kbn/agent-builder-common';
import { connectorPushedEventSchema } from '../../common/conversation_events/connector_pushed';

export const connectorPushedEventType: ConversationEventTypeDefinition<
  typeof CONNECTOR_PUSHED_EVENT_TYPE,
  typeof connectorPushedEventSchema
> = {
  type: CONNECTOR_PUSHED_EVENT_TYPE,
  payloadSchema: connectorPushedEventSchema,
  format: ({ data }) => ({
    type: 'text',
    value: data.external_url
      ? `Pushed to ${data.connector_type}: ${data.external_url}`
      : `Pushed to ${data.connector_type}`,
  }),
};
