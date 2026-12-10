/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext } from '@kbn/core/public';
import { AgenticInvestigationsPublicPlugin } from './plugin';
import type { AgenticInvestigationsPublicConfig } from './types';

export function plugin(
  initializerContext: PluginInitializerContext<AgenticInvestigationsPublicConfig>
) {
  return new AgenticInvestigationsPublicPlugin(initializerContext);
}

export type {
  AgenticInvestigationsPublicConfig,
  AgenticInvestigationsPublicPluginSetup,
  AgenticInvestigationsPublicPluginStart,
  AlertFlyoutProps,
  AlertFlyoutRegistration,
} from './types';

export {
  useAssignEscalation,
  useLinkedInvestigations,
  useListEscalations,
  useCreateEscalation,
  useAttachToEscalation,
  useSetEscalationStatus,
  useEscalationClosePreview,
  useEscalationsForInvestigation,
} from './escalations/hooks/use_escalations_api';

export {
  useAddInvestigationToCase,
  type AddInvestigationToCaseMode,
  type AddInvestigationToCaseRequest,
  type UseAddInvestigationToCaseOptions,
  type UseAddInvestigationToCaseResult,
} from './cases/use_add_investigation_to_case';
export {
  CASES_BY_CONVERSATION_IDS_QUERY_KEY,
  useCasesByConversationIds,
  type LinkedCaseSummary,
  type UseCasesByConversationIdsOptions,
} from './cases/use_cases_by_conversation_ids';
export { LinkedCasesBadge, type LinkedCasesBadgeProps } from './cases/linked_cases_badge';

export {
  useAssignInvestigation,
  useSetInvestigationStatus,
  useInvestigationClosePreview,
} from './investigations/hooks/use_investigations_api';
export { useCanManageInvestigations } from './investigations/hooks/use_can_manage_investigations';

export { escalationQueryKeys } from './escalations/query_keys';
export { impactPillsQueryKeys } from './impact/query_keys';

export {
  useEscalationImpactPills,
  useProposalImpactPills,
} from './impact/hooks/use_impact_pills_api';

export {
  useCurrentUserProfile,
  useSuggestUserProfiles,
  useUserProfiles,
  userProfileQueryKeys,
} from './user_profiles';

export {
  getAgenticInvestigationsCapabilities,
  useAgenticInvestigationsCapabilities,
  type AgenticInvestigationsCapabilities,
} from './hooks/use_agentic_investigations_capabilities';
export { useOpenInChat, type OpenInChat } from './hooks/use_open_in_chat';
export { getSharedInvestigationsQueryClient } from './shared_query_client';
export {
  useAssigneePickers,
  type AssigneePickerProps,
  type UseAssigneePickersOptions,
} from './conversation_templates/shared/connected_assignees/use_assignee_pickers';
export { useStatusSignal } from './conversation_templates/shared/connected_status/use_status_signal';
export { decisionErrorMessage } from './conversation_templates/shared/proposed_actions/decision_errors';
export { EscalationModalBoundary } from './conversation_templates/shared/escalation_modal/escalation_modal_boundary';
export {
  LazyConnectedCloseInvestigationModal,
  LazyConnectedEscalationModal,
} from './conversation_templates/shared/lazy_connected_components';

export { LazyEvidenceView, type EvidenceViewProps } from './evidence';
export {
  InvestigationCard,
  type InvestigationCardProps,
} from './conversation_templates/templates/investigation/card';
export {
  registerInvestigationAttachmentRenderer,
  type InvestigationAttachmentContentProps,
  type InvestigationAttachmentRenderer,
  type InvestigationAttachmentVariant,
} from './investigation_attachments';
