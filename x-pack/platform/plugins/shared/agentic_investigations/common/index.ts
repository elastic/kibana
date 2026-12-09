/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  AGENTIC_INVESTIGATIONS_API_VERSION,
  AGENTIC_INVESTIGATIONS_INTERNAL_URL,
  AGENTIC_INVESTIGATIONS_PLUGIN_ID,
  SUGGEST_USER_PROFILES_URL,
} from './constants';

export { userSchema } from './user';
export type { User } from './user';

export {
  EVIDENCE_CHART_TYPES,
  EVIDENCE_CHART_X_AXIS_TYPES,
  EVIDENCE_CHART_Y_AXIS_UNITS,
  MAX_EVIDENCE_CHART_ANNOTATIONS,
  MAX_EVIDENCE_CHART_LABEL_LENGTH,
  MAX_EVIDENCE_CHART_POINTS,
  MAX_EVIDENCE_CHART_SERIES,
  MAX_EVIDENCE_SHORT_TEXT_LENGTH,
  MAX_EVIDENCE_TEXT_LENGTH,
  evidenceChartSchema,
  investigationEvidenceSchema,
} from './evidence';
export type {
  EvidenceChart,
  EvidenceChartAnnotation,
  EvidenceChartSeries,
  InvestigationEvidence,
} from './evidence';

export type {
  InvestigationAttachmentDocument,
  StoredInvestigationAttachment,
} from './investigation_attachments';

// Each entity this plugin owns keeps its own barrel; the umbrella re-exports
// them so consumers have a single entry point per the plugin's public surface.
export {
  IMPACT_ATTACHMENT_TYPE,
  IMPACT_ESCALATION_SUMMARY_URL,
  IMPACT_INDEX_NAME,
  IMPACT_INTERNAL_URL,
  IMPACT_PILLS_PAGE_SIZE,
  IMPACT_PROPOSAL_SUMMARY_URL,
  MAX_ENTITY_ID_LENGTH,
  MAX_ENTITY_IDS,
  MAX_ENTITY_NAME_LENGTH,
  MAX_IMPACT_CONVERSATION_IDS,
  MAX_IMPACT_ID_LENGTH,
  MAX_IMPACT_PILLS_REACH,
  MAX_IMPACT_TOOL_ENTITIES,
  SET_IMPACT_TOOL_ID,
  attachImpactRequestSchema,
  getImpactQuerySchema,
  impactEntitiesSchema,
  impactEntitySchema,
  impactSchema,
  storedImpactEntitiesSchema,
} from './impact';

export type {
  AttachImpactRequest,
  GetImpactQuery,
  Impact,
  ImpactEntity,
  ImpactPillsResponse,
} from './impact';

// Subjects and hypotheses export constants and types only: this directory is an extra public
// dir, so every value exported here lands in the page load bundle. Their schemas stay in the
// entity barrels until a consumer outside this plugin needs them.
export {
  INVESTIGATION_SUBJECT_TRIGGER_TYPES,
  INVESTIGATION_SUBJECT_TYPES,
  MAX_SLACK_SEEN_EVENTS,
  MAX_SUBJECT_ID_LENGTH,
  MAX_SUBJECTS_PER_CONVERSATION,
  MAX_SUBJECTS_PER_REQUEST,
  SUBJECT_ATTACHMENT_TYPE,
  SUBJECT_CLAIM_INDEX_NAME,
  SUBJECT_INDEX_NAME,
} from './subjects/constants';

export type {
  AlertSubjectSnapshot,
  InvestigationSubject,
  InvestigationSubjectInput,
  InvestigationSubjectKey,
  InvestigationSubjectTriggerType,
  InvestigationSubjectType,
  SlackSeenEvent,
  SlackThreadSubject,
  SubjectLocator,
  SubjectVia,
} from './subjects/subject';

export {
  HYPOTHESES_ATTACHMENT_TYPE,
  HYPOTHESES_INDEX_NAME,
  HYPOTHESIS_STATUSES,
  MAX_HYPOTHESES,
  MAX_HYPOTHESIS_EVIDENCE,
  SET_HYPOTHESES_TOOL_ID,
} from './hypotheses/constants';

export type {
  Hypothesis,
  HypothesisStatus,
  InvestigationHypotheses,
} from './hypotheses/hypotheses';

export {
  ESCALATION_ASSIGNEES_FIELD,
  ESCALATION_ASSIGN_URL,
  ESCALATION_BY_ID_URL,
  ESCALATION_CLOSE_PREVIEW_URL,
  ESCALATION_LINK_URL,
  ESCALATION_LINKED_INVESTIGATIONS_FIELD,
  ESCALATION_LINKED_INVESTIGATIONS_URL,
  ESCALATION_STATUS_FIELD,
  ESCALATION_STATUS_URL,
  ESCALATION_SYNC_URL,
  ESCALATION_TEMPLATE_ID,
  ESCALATIONS_INTERNAL_URL,
  ESCALATIONS_UI_CAPABILITY_MANAGE,
  ESCALATIONS_UI_CAPABILITY_SHOW,
  INVESTIGATION_TEMPLATE_ID,
  MAX_ESCALATION_ASSIGNEES,
  MAX_ESCALATION_LINKED_INVESTIGATIONS,
  MAX_ESCALATIONS_PAGE_SIZE,
  createEscalationRequestSchema,
  escalationStatusSchema,
  escalationVisibilitySchema,
  linkEscalationRequestSchema,
  listEscalationsQuerySchema,
} from './escalations';

// Only what a browser consumer of the query API needs: every value exported here lands in the
// page load bundle. The query API's bounds and the tool id stay in `investigations/constants`.
export {
  INVESTIGATION_ASSIGN_URL,
  INVESTIGATION_BY_ID_URL,
  INVESTIGATION_CLOSE_PREVIEW_URL,
  INVESTIGATION_SEVERITIES,
  INVESTIGATION_SEVERITY_URL,
  INVESTIGATION_STATUS_URL,
  INVESTIGATIONS_INTERNAL_URL,
  INVESTIGATIONS_PRIVILEGES_URL,
  INVESTIGATIONS_SEVERITY_COUNTS_URL,
  INVESTIGATIONS_TAGS_URL,
  INVESTIGATIONS_TEAMS_URL,
  INVESTIGATIONS_SERVICES_URL,
  INVESTIGATION_TEAM_URL,
  INVESTIGATION_TEAM_NONE,
  INVESTIGATIONS_TAGS_BULK_UPDATE_URL,
  INVESTIGATIONS_TAGS_RENAME_URL,
  INVESTIGATION_TAGS_URL,
  INVESTIGATIONS_UI_CAPABILITY_MANAGE,
  INVESTIGATIONS_UI_CAPABILITY_READ,
  INVESTIGATIONS_UI_CAPABILITY_SHOW,
} from './investigations/constants';
export type {
  InvestigationsPrivilegesResponse,
  ReadManagePrivileges,
} from './investigations/privileges';

export { isInvestigationSeverity } from './investigations/severity';
export {
  DEFAULT_TAG_ALIASES,
  DEFAULT_TAG_KEYS,
  DEFAULT_TAG_VOCABULARY,
  MAX_TAGS_PER_INVESTIGATION,
  MAX_TAG_VALUE_LENGTH,
  computeEffectiveTags,
  groupTagsByKey,
  matchesTagFilter,
  normalizeTag,
  normalizeTags,
  tagInputSchema,
  tagKey,
  tagValue,
} from './investigations/tags';
export {
  INVESTIGATION_TAGS_CHANGED_EVENT_TYPE,
  MAX_BULK_TAG_UPDATE_IDS,
  bulkUpdateInvestigationTagsRequestSchema,
  renameInvestigationTagRequestSchema,
  updateInvestigationTagsRequestSchema,
} from './investigations/tags_change';
export type {
  BulkUpdateInvestigationTagsRequest,
  BulkUpdateInvestigationTagsResponse,
  InvestigationTagsChangedEventData,
  RenameInvestigationTagRequest,
  RenameInvestigationTagResponse,
  UpdateInvestigationTagsRequest,
  UpdateInvestigationTagsResponse,
} from './investigations/tags_change';
export {
  INVESTIGATION_TEAM_CHANGED_EVENT_TYPE,
  investigationTeams,
  normalizeServiceName,
  setInvestigationTeamRequestSchema,
} from './investigations/team_change';
export type {
  InvestigationTeamChangedEventData,
  SetInvestigationTeamRequest,
  SetInvestigationTeamResponse,
} from './investigations/team_change';
export {
  INVESTIGATION_ROUTING_STATES,
  INVESTIGATION_TEAM_ROLE_REASONS,
  INVESTIGATION_TEAM_ROLES,
  affectedRoles,
  isUnrouted,
  parseTeamRoles,
  responsibleRoles,
  serializeTeamRoles,
} from './investigations/team_roles';
export type {
  InvestigationOwnerEvidence,
  InvestigationRoutingState,
  InvestigationRoutingView,
  InvestigationSuggestedTeam,
  InvestigationTeamRole,
  InvestigationTeamRoleName,
  InvestigationTeamRoleReason,
} from './investigations/team_roles';
export type { NormalizeTagResult, NormalizeTagsResult, TagVocabulary } from './investigations/tags';
export { isInvestigationTitlePending } from './investigations/title';
export {
  INVESTIGATION_RUN_FAILED_EVENT_TYPE,
  INVESTIGATION_RUN_TIMED_OUT_EVENT_TYPE,
  MAX_INVESTIGATION_RUN_FAILURE_TEXT_LENGTH,
  investigationRunFailedEventSchema,
} from './investigations/run_failure';
export type { InvestigationRunFailedEventData } from './investigations/run_failure';

// Query API shapes. Types only, like subjects and hypotheses: the schemas stay in the entity
// barrel so the page load bundle does not carry them.
export type {
  Investigation,
  InvestigationFilters,
  InvestigationFiltersInput,
  InvestigationHypothesesResponse,
  InvestigationImpactEntityResponse,
  InvestigationImpactResponse,
  InvestigationMetadata,
  InvestigationMetadataStatus,
  InvestigationProposalSummary,
  InvestigationSeverity,
  InvestigationSeverityCounts,
  InvestigationTagCounts,
  InvestigationTeamCounts,
  InvestigationServiceCounts,
  InvestigationSeverityFilterValue,
  InvestigationsSortField,
  InvestigationSubjectResponse,
  InvestigationSummary,
  ListInvestigationsQuery,
  ListInvestigationsQueryInput,
  ListInvestigationsResponse,
} from './investigations/investigation';

export {
  setInvestigationStatusRequestSchema,
  setEscalationStatusRequestSchema,
} from './investigations/status';

export type {
  SetInvestigationStatusRequest,
  SetInvestigationStatusResponse,
  InvestigationClosePreviewResponse,
  ClosePreviewProposal,
  SetEscalationStatusRequest,
  SetEscalationStatusResponse,
  EscalationClosePreviewResponse,
} from './investigations/status';

export type {
  SetInvestigationSeverityRequest,
  SetInvestigationSeverityResponse,
  InvestigationSeverityChangedEventData,
} from './investigations/severity_change';
export { INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE } from './investigations/severity_change';

export {
  assignConversationRequestBodySchema,
  assignConversationRequestParamsSchema,
} from './assignments/assignment';
export type { AssignConversationRequest } from './assignments/assignment';

export type {
  CreateEscalationRequest,
  EscalationConversation,
  EscalationConversationSummary,
  EscalationStatus,
  EscalationVisibility,
  LinkEscalationRequest,
  LinkedInvestigationSummary,
  ListEscalationsQuery,
  ListEscalationsResponse,
  ListLinkedInvestigationsResponse,
  SyncEscalationResponse,
} from './escalations';

export {
  AppendWorkflowExecutionIdStepId,
  appendWorkflowExecutionIdStepCommonDefinition,
  appendWorkflowExecutionIdStepInputSchema,
  appendWorkflowExecutionIdStepOutputSchema,
} from './workflow_execution/step_types';
