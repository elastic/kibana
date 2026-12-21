/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { createDetectionsApi } from '@kbn/security-solution-test-api-clients/scout';
import type { Proposal } from '@kbn/proposals-common';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import type { FindRulesResponse } from '../../../../../common/api/detection_engine/rule_management/find_rules/find_rules_route.gen';
import {
  expectStatus,
  findStepOutputObject,
  listProposals,
  readInvestigationId,
  STEP_TIMEOUT_MS,
  type SpaceArgs,
} from '../review_harness';
import { GAP_INDICATOR_INDEX } from './common';

export type ListedRule = FindRulesResponse['data'][number];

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

/** Why the review's rule creation proposed nothing: its skip reason, or its error. */
export const readCreationOutcome = (
  review: WorkflowExecutionDto
): { skipReason: string; error: string } => {
  const output = findStepOutputObject(review, 'emit_result');
  return {
    skipReason: String(output?.creation_skip_reason ?? ''),
    error: String(output?.creation_error ?? ''),
  };
};

/** What the review reports for an installed rule: whether the coverage was confirmed, and whether it enabled the rule. */
export const readCoverageOutcome = (
  review: WorkflowExecutionDto
): { coverageConfirmed: boolean; ruleEnabled: boolean } => {
  const output = findStepOutputObject(review, 'emit_result');
  return {
    coverageConfirmed: output?.coverage_confirmed === true,
    ruleEnabled: output?.rule_enabled === true,
  };
};

/** The proposals of the investigation the review opened. */
export const readReviewProposals = async (
  space: SpaceArgs,
  review: WorkflowExecutionDto
): Promise<Proposal[]> => {
  const conversationId = readInvestigationId(review);
  if (!conversationId) {
    throw new Error(`Review ${review.id} opened no investigation`);
  }
  return listProposals({ ...space, conversationId, timeoutMs: STEP_TIMEOUT_MS });
};
