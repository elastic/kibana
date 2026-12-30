/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import { MAX_COMMENT_LENGTH } from '../../../../constants';
import { SUPPORTED_HOST_OS_TYPE } from '../../../../endpoint/constants';
import {
  RESPONSE_ACTION_AGENT_TYPE,
  RESPONSE_ACTION_ALERT_IDS_MAX_SIZE,
  RESPONSE_ACTION_CASE_IDS_MAX_SIZE,
  RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE,
  RESPONSE_ACTION_ID_MAX_LENGTH,
} from '../../../../endpoint/service/response_actions/constants';
import {
  EXPORT_PROVIDER_ID_MAX_LENGTH,
  EXPORT_PROVIDER_ID_PATTERN,
} from '../../../../endpoint/service/response_actions/export_providers';

export const AgentTypeSchemaLiteral = RESPONSE_ACTION_AGENT_TYPE.map((agentType) =>
  schema.literal(agentType)
);

export const agentTypesSchema = {
  schema: schema.oneOf(
    // @ts-expect-error TS2769: No overload matches this call
    AgentTypeSchemaLiteral
  ),
  options: {
    minSize: 1,
    maxSize: RESPONSE_ACTION_AGENT_TYPE.length,
  },
};

export const HostOsTypeSchemaLiteral = SUPPORTED_HOST_OS_TYPE.map((osType) =>
  schema.literal(osType)
);

export const BaseActionRequestSchema = {
  /** A list of endpoint IDs whose hosts will be isolated (Fleet Agent IDs will be retrieved for these) */
  endpoint_ids: schema.arrayOf(
    schema.string({ minLength: 1, maxLength: RESPONSE_ACTION_ID_MAX_LENGTH }),
    {
      minSize: 1,
      maxSize: RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE,
      validate: (endpointIds) => {
        if (endpointIds.map((v) => v.trim()).some((v) => !v.length)) {
          return 'endpoint_ids cannot contain empty strings';
        }
      },
    }
  ),
  /** If defined, any case associated with the given IDs will be updated */
  alert_ids: schema.maybe(
    schema.arrayOf(schema.string({ minLength: 1, maxLength: RESPONSE_ACTION_ID_MAX_LENGTH }), {
      minSize: 1,
      maxSize: RESPONSE_ACTION_ALERT_IDS_MAX_SIZE,
      validate: (alertIds) => {
        if (alertIds.map((v) => v.trim()).some((v) => !v.length)) {
          return 'alert_ids cannot contain empty strings';
        }
      },
    })
  ),
  /** Case IDs to be updated */
  case_ids: schema.maybe(
    schema.arrayOf(schema.string({ minLength: 1, maxLength: RESPONSE_ACTION_ID_MAX_LENGTH }), {
      minSize: 1,
      maxSize: RESPONSE_ACTION_CASE_IDS_MAX_SIZE,
      validate: (caseIds) => {
        if (caseIds.map((v) => v.trim()).some((v) => !v.length)) {
          return 'case_ids cannot contain empty strings';
        }
      },
    })
  ),
  comment: schema.maybe(schema.string({ maxLength: MAX_COMMENT_LENGTH })),
  parameters: schema.maybe(schema.object({})),
  agent_type: schema.maybe(
    schema.oneOf(
      // @ts-expect-error TS2769: No overload matches this call
      AgentTypeSchemaLiteral,
      { defaultValue: 'endpoint' }
    )
  ),
};

export const NoParametersRequestSchema = {
  body: schema.object({ ...BaseActionRequestSchema }),
};
export type BaseActionRequestBody = TypeOf<typeof NoParametersRequestSchema.body>;

/**
 * `parameters.export` of the `get-file` and `memory-dump` response actions: the id of an export provider
 * in the host's Elastic Defend policy. Endpoint uploads the output there instead of to Fleet.
 */
export const ExportParameterSchema = schema.maybe(
  schema.string({
    minLength: 1,
    maxLength: EXPORT_PROVIDER_ID_MAX_LENGTH,
    validate: (value) => {
      // Must have the format of an export provider `id` (see `EXPORT_PROVIDER_ID_PATTERN`)
      if (!EXPORT_PROVIDER_ID_PATTERN.test(value)) {
        return 'export can only contain letters, digits, "_" and "-"';
      }
    },
  })
);
