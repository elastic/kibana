/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';

export const inferenceEndpointsSchemaV2 = schema.arrayOf(
  schema.object({
    id: schema.string({
      minLength: 1,
      maxLength: 256,
      meta: {
        description:
          'The inference endpoint ID, for example `.anthropic-claude-4.6-sonnet-chat_completion`. Up to 256 characters.',
      },
    }),
    parameters: schema.maybe(
      schema.object(
        {
          reasoning: schema.maybe(
            schema.object(
              {
                effort: schema.maybe(
                  schema.oneOf(
                    [
                      schema.literal('none'),
                      schema.literal('minimal'),
                      schema.literal('low'),
                      schema.literal('medium'),
                      schema.literal('high'),
                      schema.literal('xhigh'),
                    ],
                    {
                      meta: {
                        description:
                          'How much reasoning the model does before it answers, from `none` (no reasoning) to `xhigh` (the most). Higher levels can give better answers but are slower and use more tokens. Supported levels depend on the model. When the endpoint lists the levels it supports, any other level is rejected with a 400 error; otherwise the level is saved without a check, so a successful save does not confirm that the model supports it. When omitted, no effort is saved for the endpoint.',
                      },
                    }
                  )
                ),
              },
              {
                meta: {
                  description: 'Reasoning options for models that support reasoning.',
                },
              }
            )
          ),
        },
        {
          meta: {
            description:
              'Optional parameters for this endpoint. Saved endpoints do not inherit parameters from the feature’s recommended endpoints.',
          },
        }
      )
    ),
  }),
  {
    minSize: 0,
    maxSize: 30,
    meta: {
      description:
        'The inference endpoints the feature uses, in order of preference. The first endpoint that can be resolved is used by default; IDs that do not resolve are skipped. Up to 30 endpoints. An empty list saves an explicit choice of no endpoints.',
    },
  }
);

export const inferenceSettingsSchemaV2 = schema.object({
  features: schema.arrayOf(
    schema.object({
      feature_id: schema.string({
        minLength: 1,
        maxLength: 256,
        meta: {
          description:
            'The AI feature ID, for example `agent_builder`. Must be a registered feature or one already in the saved settings. Up to 256 characters.',
        },
      }),
      endpoints: inferenceEndpointsSchemaV2,
    }),
    {
      maxSize: 30,
      meta: {
        description:
          'The model assignments for each AI feature, up to 30 features. Each feature can appear once. A feature left out of a full replacement loses its saved assignment. It then uses, in order: a parent feature’s saved assignment, the space’s default AI connector (if one is set and the feature does not opt out of it), the feature’s recommended endpoints, or the Kibana default chat completion endpoint. When the space is set to use only the default AI connector, every feature uses that connector and saved assignments are ignored.',
      },
    }
  ),
});
