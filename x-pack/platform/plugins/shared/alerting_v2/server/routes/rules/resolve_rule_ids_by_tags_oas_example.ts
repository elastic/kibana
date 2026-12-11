/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS,
  type ResolveRuleIdsByTagsBody,
  type ResolveRuleIdsByTagsResponse,
} from '@kbn/alerting-v2-schemas';
import type { AlertingOasOperationObject } from '../oas_types';
import { buildOasOperation, invalidResponseExample } from '../oas_utils';
import { INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION } from '../route_descriptions';

export const RESOLVE_RULE_IDS_BY_TAGS_REQUEST: ResolveRuleIdsByTagsBody = {
  tags: ['production', 'payments'],
};

export const RESOLVE_RULE_IDS_BY_TAGS_RESPONSE: ResolveRuleIdsByTagsResponse = {
  ids: ['6b8f2a40-1c2d-4e5f-9a0b-1c2d3e4f5a6b', 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'],
};

export const resolveRuleIdsByTagsOasExamples = (): AlertingOasOperationObject =>
  buildOasOperation({
    requestBody: {
      name: 'resolveRuleIdsByTagsRequest',
      summary: 'Rule tags to resolve',
      value: RESOLVE_RULE_IDS_BY_TAGS_REQUEST,
    },
    responses: {
      200: {
        name: 'resolveRuleIdsByTagsResponse',
        summary: 'IDs of the alert rules with any of the tags',
        value: RESOLVE_RULE_IDS_BY_TAGS_RESPONSE,
      },
      400: invalidResponseExample({
        summary: INVALID_SCHEMA_OR_PARAMETERS_DESCRIPTION,
        message: `tags: Too big: expected array to have <=${RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS} items`,
        details: {
          errors: {
            errors: [],
            properties: {
              tags: {
                errors: [
                  `Too big: expected array to have <=${RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS} items`,
                ],
              },
            },
          },
        },
      }),
    },
  });
