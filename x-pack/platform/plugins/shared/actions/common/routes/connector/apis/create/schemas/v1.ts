/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { MAX_CONNECTOR_TYPE_ID_LENGTH } from '@kbn/connector-specs';
import { validateEmptyStrings } from '../../../../../validate_empty_strings';
import { validateConnectorId } from '../../../../../validate_connector_id';
import {
  CONNECTOR_CONFIG_KEY_MAX_LENGTH,
  CONNECTOR_ID_MAX_LENGTH,
  CONNECTOR_NAME_MAX_LENGTH,
  CONNECTOR_SPEC_VERSION_MAX_LENGTH,
} from '../../../../..';

export const createConnectorRequestParamsSchema = schema.maybe(
  schema.object({
    id: schema.maybe(
      schema.string({
        minLength: 1,
        maxLength: CONNECTOR_ID_MAX_LENGTH,
        validate: validateConnectorId,
        meta: { description: 'An identifier for the connector.' },
      })
    ),
  })
);

const createConnectorRequestBodyFields = {
  name: schema.string({
    maxLength: CONNECTOR_NAME_MAX_LENGTH,
    validate: validateEmptyStrings,
    meta: { description: 'The display name for the connector.' },
  }),
  connector_type_id: schema.string({
    maxLength: MAX_CONNECTOR_TYPE_ID_LENGTH,
    validate: validateEmptyStrings,
    meta: { description: 'The type of connector.' },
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
  acl: schema.maybe(
    schema.object(
      {
        general: schema.object({
          access: schema.oneOf(
            [schema.literal('none'), schema.literal('use'), schema.literal('edit')],
            {
              meta: {
                description:
                  'What everyone else in the space can do: nothing, run the connector, or also edit it.',
              },
            }
          ),
        }),
        entries: schema.arrayOf(
          schema.object({
            type: schema.oneOf([schema.literal('user'), schema.literal('service_account')]),
            id: schema.string({ minLength: 1, maxLength: 1024 }),
            access: schema.literal('use'),
          }),
          { maxSize: 100, defaultValue: [] }
        ),
      },
      {
        meta: {
          description:
            'Initial access to the connector. The creator becomes its owner. Only valid when object-level security (OLS) is enabled.',
        },
      }
    )
  ),
};

const isInboundEventsEnabledCreateField = {
  is_inbound_events_enabled: schema.maybe(
    schema.boolean({
      meta: {
        description:
          'When true, this connector can receive inbound events. Only valid for connectors that both send and receive. Defaults to false. Generate the webhook token after create.',
      },
    })
  ),
};

const isOutboundActionsEnabledCreateField = {
  is_outbound_actions_enabled: schema.maybe(
    schema.boolean({
      meta: {
        availability: { since: '9.7.0' },
        description:
          'When false, this connector does not run actions, and its credentials and action settings are optional. Only valid for connectors that both send and receive, and at least one of inbound events or outbound actions must be on. Defaults to true.',
      },
    })
  ),
};

const specVersionCreateField = {
  spec_version: schema.maybe(
    schema.string({
      maxLength: CONNECTOR_SPEC_VERSION_MAX_LENGTH,
      meta: {
        description:
          'The connector schema version, as a major (for example, "1") or exact major.minor (for example, "1.3"). When omitted, versioned connector types use the latest accepted minor of major 1.',
      },
    })
  ),
};

/** Create-connector body schema; omit `is_inbound_events_enabled` unless inbound events are enabled. */
export const getCreateConnectorRequestBodySchema = (
  includeInboundEventsField: boolean,
  includeSpecVersionField: boolean
) =>
  schema.object(
    {
      ...createConnectorRequestBodyFields,
      ...(includeInboundEventsField ? isInboundEventsEnabledCreateField : {}),
      ...(includeInboundEventsField ? isOutboundActionsEnabledCreateField : {}),
      ...(includeSpecVersionField ? specVersionCreateField : {}),
    },
    { meta: { id: 'new_connector' } }
  );

/** Flag-on schema so TypeOf includes the optional field. */
export const createConnectorRequestBodySchema = getCreateConnectorRequestBodySchema(true, true);
