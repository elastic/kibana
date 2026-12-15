/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { createDetectionsApi } from '@kbn/security-solution-test-api-clients/scout';
import type { FindRulesResponse } from '../../../../../common/api/detection_engine/rule_management/find_rules/find_rules_route.gen';
import { expectStatus, type SpaceArgs } from '../review_harness';
import { GAP_INDICATOR_INDEX } from './common';

/** A rule as the detection engine lists it. */
export type ListedRule = FindRulesResponse['data'][number];

/** The status the review left on the gap indicator, such as `pending` or `processed`. */
export const readGapStatus = async (
  esClient: EsClient,
  indicatorId: string
): Promise<string | undefined> => {
  const { _source: source } = await esClient.get<{ attributes?: { status?: string } }>({
    index: GAP_INDICATOR_INDEX,
    id: indicatorId,
  });
  return source?.attributes?.status;
};

/** Every rule of the space. The space starts with none, so these are the rules the review created. */
export const listSpaceRules = async ({
  apiClient,
  headers,
  spaceId,
}: SpaceArgs): Promise<ListedRule[]> => {
  const response = await createDetectionsApi(apiClient).findRules(
    { query: { per_page: 100 } },
    { headers, kibanaSpace: spaceId }
  );
  expectStatus('List the rules of the space', response);
  return response.body.data;
};
