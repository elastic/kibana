/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { PROPOSAL_ATTACHMENT_TYPE, proposalAttachmentDataSchema } from './src/attachment';
export type { ProposalAttachmentData } from './src/attachment';

export {
  MAX_CHARTS_SUMMARY_BUCKETS,
  PROPOSALS_API_VERSION,
  PROPOSALS_CREATE_TOOL_ID,
  PROPOSALS_REVISE_TOOL_ID,
  PROPOSALS_INDEX_NAME,
  PROPOSALS_INTERNAL_URL,
  PROPOSAL_SETTLING_POLL_INTERVAL_MS,
  PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS,
  PROPOSAL_FAST_SETTLING_WINDOW_MS,
  PROPOSAL_CATEGORY_TODO,
  PROPOSAL_UNCATEGORIZED,
  PROPOSALS_RESUME_CHANNEL,
  PROPOSALS_UI_CAPABILITY_DECIDE,
  PROPOSALS_UI_CAPABILITY_SHOW,
  PROPOSAL_APPROVE_URL,
  PROPOSAL_BY_ID_URL,
  PROPOSAL_DISMISS_URL,
  PROPOSAL_REOPEN_URL,
  PROPOSAL_REVISIONS_URL,
  PROPOSAL_CHARTS_SUMMARY_URL,
} from './src/constants';

// The action-workflow contract is owned by @kbn/workflows, where the action
// YAML files live; re-exported here so consumers have one import site.
export { ACTION_WORKFLOW_TAG, actionMetadataSchema } from '@kbn/workflows';
export type { ActionMetadata } from '@kbn/workflows';

export type {
  ActionApprovalPolicy,
  ActionCategory,
  ActionCatalogEntry,
  ActionImpact,
  ActionSubjectKind,
  JsonSchema,
  ListActionsResponse,
} from './src/action_catalog';

export {
  approveProposalRequestSchema,
  boundedActionInput,
  createProposalRequestSchema,
  dismissProposalRequestSchema,
  dismissReasonSchema,
  isAwaitingDecision,
  isGatelessProposal,
  isTodoProposal,
  isExpired,
  isAborted,
  isProposalSettling,
  isAwaitingRetry,
  isTerminal,
  OPEN_PROPOSAL_STATUSES,
  SETTLED_PROPOSAL_STATUSES,
  listProposalsQuerySchema,
  MAX_PROPOSALS_PAGE_OFFSET,
  MAX_PROPOSALS_PAGE_SIZE,
  DEFAULT_PROPOSAL_TITLE,
  MAX_COMMENT_LENGTH,
  MAX_TITLE_LENGTH,
  proposalFiltersSchema,
  proposalCategorySchema,
  proposalConfidenceSchema,
  proposalDecisionSchema,
  proposalGateSchema,
  proposalImpactSchema,
  proposalOriginSchema,
  proposalSchema,
  proposalChartsSummaryQuerySchema,
  proposalStatusSchema,
  proposalUserSchema,
  undecidedEndStatus,
} from './src/proposal';

export type {
  ApproveProposalRequest,
  CreateProposalRequest,
  DismissProposalRequest,
  DismissReason,
  ListProposalsQuery,
  ListProposalsResponse,
  Proposal,
  ProposalCategory,
  ProposalConfidence,
  ProposalDecision,
  ProposalDecisionMode,
  ProposalFilters,
  ProposalGate,
  ProposalImpact,
  ProposalOrigin,
  ProposalChartsSummaryBucket,
  ProposalChartsSummaryQuery,
  ProposalChartsSummaryResponse,
  ProposalStatus,
  ProposalUser,
  ProposalWithMetadata,
} from './src/proposal';

export {
  PROPOSAL_DECIDED_EVENT_TYPE,
  getProposalDecisionOutcome,
  proposalDecidedEventSchema,
  proposalDecisionOutcomeSchema,
  toProposalDecidedEventData,
} from './src/decision_event';

export type { ProposalDecidedEventData, ProposalDecisionOutcome } from './src/decision_event';

export { reviseProposalRequestSchema, reviseProposalResponseSchema } from './src/revision';

export type { ReviseProposalRequest, ReviseProposalResponse } from './src/revision';

// Step schemas and ids, shared by the server handlers and the browser
// definitions that surface each step in the YAML editor.
export {
  AbortProposalStepId,
  abortProposalStepCommonDefinition,
  abortProposalStepInputSchema,
  abortProposalStepOutputSchema,
  CheckDecidePrivilegesStepId,
  checkDecidePrivilegesStepCommonDefinition,
  checkDecidePrivilegesStepInputSchema,
  checkDecidePrivilegesStepOutputSchema,
  isExternalResumePrincipal,
  CloneProposalStepId,
  cloneProposalStepCommonDefinition,
  cloneProposalStepInputSchema,
  cloneProposalStepOutputSchema,
  CreateProposalStepId,
  createProposalStepCommonDefinition,
  createProposalStepInputSchema,
  createProposalStepOutputSchema,
  GetLatestRevisionStepId,
  getLatestRevisionStepCommonDefinition,
  getLatestRevisionStepInputSchema,
  getLatestRevisionStepOutputSchema,
  GetProposalStepId,
  getProposalStepCommonDefinition,
  getProposalStepInputSchema,
  getProposalStepOutputSchema,
  SettleIncompleteProposalStepId,
  settleIncompleteProposalStepCommonDefinition,
  settleIncompleteProposalStepInputSchema,
  settleIncompleteProposalStepOutputSchema,
  settleIncompleteProposalStatusSchema,
  UpdateProposalStepId,
  updateProposalStepCommonDefinition,
  updateProposalStepInputSchema,
  updateProposalStepOutputSchema,
} from './src/step_types';
