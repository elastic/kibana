/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { validateEmptyStrings } from '../../../../../validate_empty_strings';
import {
  CONNECTOR_CONFIG_KEY_MAX_LENGTH,
  CONNECTOR_ID_MAX_LENGTH,
  CONNECTOR_NAME_MAX_LENGTH,
  CONNECTOR_SPEC_VERSION_MAX_LENGTH,
} from '../../../../..';

export const updateConnectorParamsSchema = schema.object({
  id: schema.string({
    maxLength: CONNECTOR_ID_MAX_LENGTH,
    meta: { description: 'An identifier for the connector.' },
  }),
});

const updateConnectorBodyFields = {
  name: schema.string({
    maxLength: CONNECTOR_NAME_MAX_LENGTH,
    validate: validateEmptyStrings,
    meta: { description: 'The display name for the connector.' },
  }),
  config: schema.recordOf(
    schema.string({ maxLength: CONNECTOR_CONFIG_KEY_MAX_LENGTH }),
    schema.any({ validate: validateEmptyStrings }),
    {
      defaultValue: {},
    }
  ),
  secrets: schema.recordOf(
    schema.string({ maxLength: CONNECTOR_CONFIG_KEY_MAX_LENGTH }),
    schema.any({ validate: validateEmptyStrings }),
    {
      defaultValue: {},
    }
  ),
};

const specVersionUpdateField = {
  spec_version: schema.maybe(
    schema.string({
      maxLength: CONNECTOR_SPEC_VERSION_MAX_LENGTH,
      meta: {
        description:
          'The connector schema version to move to, as a major (for example, "1"), a minor (for example, "1.3"), or an exact major.minor.patch (for example, "1.3.0"). A major or minor moves to its latest accepted version. When omitted, versioned connectors keep their major and move to its latest accepted version.',
      },
    })
  ),
};

const isInboundEventsEnabledUpdateField = {
  is_inbound_events_enabled: schema.maybe(
    schema.boolean({
      meta: {
        description:
          'Turn receiving inbound events on or off. Omit to keep the current setting. Only valid for connectors that both send and receive.',
      },
    })
  ),
};

const isOutboundActionsEnabledUpdateField = {
  is_outbound_actions_enabled: schema.maybe(
    schema.boolean({
      meta: {
        availability: { since: '9.7.0' },
        description:
          'Turn running outbound actions on or off. Omit to keep the current setting. When false, credentials and action settings are optional. Only valid for connectors that both send and receive, and at least one of inbound events or outbound actions must be on.',
      },
    })
  ),
};

/** Update-connector body schema; omit `is_inbound_events_enabled` unless inbound events are enabled. */
export const getUpdateConnectorBodySchema = (
  includeInboundEventsField: boolean,
  includeSpecVersionField: boolean
) =>
  schema.object(
    {
      ...updateConnectorBodyFields,
      ...(includeSpecVersionField ? specVersionUpdateField : {}),
      ...(includeInboundEventsField ? isInboundEventsEnabledUpdateField : {}),
      ...(includeInboundEventsField ? isOutboundActionsEnabledUpdateField : {}),
    },
    { meta: { id: 'update_connector' } }
  );

/** Flag-on schema so TypeOf includes the optional field. */
export const updateConnectorBodySchema = getUpdateConnectorBodySchema(true, true);
