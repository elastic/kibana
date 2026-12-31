/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts } from '@kbn/core/public';
import type { ConversationOriginType } from '../chat/conversation';
import type { ConversationWriteSource } from '../triggers';

/**
 * Event type constants for Agent Builder telemetry events.
 */
const TELEMETRY_PREFIX = 'agent_builder';
export const AGENT_BUILDER_EVENT_TYPES = {
  OptInAction: `${TELEMETRY_PREFIX}_opt_in_action`,
  OptOut: `${TELEMETRY_PREFIX}_opt_out`,
  UiClick: `${TELEMETRY_PREFIX}_ui_click`,
  AddToChatClicked: `${TELEMETRY_PREFIX}_add_to_chat_clicked`,
  FileAdded: `${TELEMETRY_PREFIX}_file_added`,
  FileUploadFinished: `${TELEMETRY_PREFIX}_file_upload_finished`,
  FileRejected: `${TELEMETRY_PREFIX}_file_rejected`,
  DocumentRead: `${TELEMETRY_PREFIX}_document_read`,
  AgentCreated: `${TELEMETRY_PREFIX}_agent_created`,
  AgentUpdated: `${TELEMETRY_PREFIX}_agent_updated`,
  ToolCreated: `${TELEMETRY_PREFIX}_tool_created`,
  SkillCreated: `${TELEMETRY_PREFIX}_skill_created`,
  SkillUpdated: `${TELEMETRY_PREFIX}_skill_updated`,
  SkillDeleted: `${TELEMETRY_PREFIX}_skill_deleted`,
  SkillInvoked: `${TELEMETRY_PREFIX}_skill_invoked`,
  PluginImported: `${TELEMETRY_PREFIX}_plugin_imported`,
  RoundComplete: `${TELEMETRY_PREFIX}_round_complete`,
  ExecutionComplete: `${TELEMETRY_PREFIX}_execution_complete`,
  RoundError: `${TELEMETRY_PREFIX}_round_error`,
  ToolCallSuccess: `${TELEMETRY_PREFIX}_tool_call_success`,
  ToolCallError: `${TELEMETRY_PREFIX}_tool_call_error`,
  ManageEntityListView: `${TELEMETRY_PREFIX}_manage_entity_list_view`,
  UsedByWarningShown: `${TELEMETRY_PREFIX}_used_by_warning_shown`,
  UsedByWarningProceeded: `${TELEMETRY_PREFIX}_used_by_warning_proceeded`,
  InappChatOpen: `${TELEMETRY_PREFIX}_inapp_chat_open`,
  FullscreenEntryPoint: `${TELEMETRY_PREFIX}_fullscreen_entry_point`,
  HitlPromptShown: `${TELEMETRY_PREFIX}_hitl_prompt_shown`,
  HitlQuestionAnswered: `${TELEMETRY_PREFIX}_hitl_question_answered`,
  FeedbackSubmitted: `${TELEMETRY_PREFIX}_feedback_submitted`,
  FeedbackRetracted: `${TELEMETRY_PREFIX}_feedback_retracted`,
  CompactionTriggered: `${TELEMETRY_PREFIX}_compaction_triggered`,
  ConversationSnapshot: `${TELEMETRY_PREFIX}_conversation_snapshot`,
  ConversationFieldsChanged: `${TELEMETRY_PREFIX}_conversation_fields_changed`,
  ThreadCreated: `${TELEMETRY_PREFIX}_thread_created`,
} as const;

export type OptInSource =
  | 'security_settings_menu'
  | 'stack_management'
  | 'security_ab_tour'
  | 'agent_builder_nav_control';

export type OptInAction =
  | 'step_reached'
  | 'confirmation_shown'
  | 'confirmed'
  | 'canceled'
  | 'error';

export interface ReportOptInActionParams {
  action: OptInAction;
  source: OptInSource;
  /** Announcement modal design variant when the event originates from that flow. */
  announcement_variant?: '1a' | '1b' | '2a';
  /** Whether the user had prior Observability or Security AI Assistant conversations (current space). */
  had_prior_ai_assistant_usage?: boolean;
}

export interface ReportOptOutParams {
  source: 'security_settings_menu' | 'stack_management' | 'agent_builder_nav_control';
  announcement_variant?: '1a' | '1b' | '2a';
  had_prior_ai_assistant_usage?: boolean;
}

export interface ReportAddToChatClickedParams {
  pathway: string;
  attachments?: string[];
  item_count?: number;
}

/** Why a file was refused before it was added to the message. */
export type FileRejectedReason =
  | 'invalid_type'
  | 'too_large'
  | 'too_many'
  | 'text_too_long'
  | 'agent_running'
  | 'model_unsupported';

export type FileUploadOutcome = 'success' | 'failed' | 'cancelled';

/** Why an added file could not be uploaded or read in the browser. */
export type FileUploadFailureReason = 'upload_error' | 'invalid_content' | 'text_too_long';

export interface ReportFileAddedParams {
  mime_type: string;
  file_size: number;
}

export interface ReportFileUploadFinishedParams {
  outcome: FileUploadOutcome;
  mime_type: string;
  file_size: number;
  reason?: FileUploadFailureReason;
}

export interface ReportFileRejectedParams {
  reason: FileRejectedReason;
  mime_type: string;
  file_size: number;
}

export type DocumentReadOutcome =
  | 'success'
  | 'not_available'
  | 'no_text'
  | 'extraction_failed'
  | 'timeout'
  | 'text_too_long';

export interface ReportDocumentReadParams {
  outcome: DocumentReadOutcome;
  mime_type: string;
  file_size: number;
  /** Absent when the reader was not called. */
  duration_ms?: number;
  text_length: number;
}

export type AgentBuilderUiClickElementKind =
  | 'button'
  | 'link'
  | 'role_button'
  | 'input_button'
  | 'other';

export interface ReportUiClickParams {
  ebt_element: string;
  ebt_action?: string;
  ebt_detail?: string;
  element_kind: AgentBuilderUiClickElementKind;
}

export type TelemetryConversationOrigin = `${ConversationOriginType}`;

const CONVERSATION_ORIGIN_DESCRIPTION =
  'External system the conversation round came from (e.g. Slack). Unset when the round is not attributed to an external system, which includes rounds from the UI, from the API, and from sub-agent runs.';

/** Whether a round ran in a thread or in a conversation that is not one. */
export type TelemetryConversationKind = 'parent' | 'thread';

const CONVERSATION_KIND_DESCRIPTION =
  'Whether the round ran in a thread (thread) or in a conversation that is not a thread (parent).';

const PARENT_CONVERSATION_ID_DESCRIPTION =
  'ID of the conversation the thread was started from. Set only when conversation_kind is thread.';

const ROUND_WORKFLOW_EXECUTION_ID_DESCRIPTION =
  'For a round started by a workflow ai.agent step, or by a sub-agent of such a round, the ID of that workflow execution (the engine-generated workflowExecutionId). Unset for every other round.';

export interface ReportRoundCompleteParams {
  agent_id: string;
  attachments?: string[];
  conversation_id?: string;
  conversation_kind: TelemetryConversationKind;
  parent_conversation_id?: string;
  execution_id?: string;
  origin?: TelemetryConversationOrigin;
  input_tokens: number;
  cached_input_tokens?: number;
  reasoning_tokens?: number;
  models?: string[];
  models_count?: number;
  llm_calls: number;
  message_length: number;
  model?: string;
  model_provider?: string;
  output_tokens: number;
  round_id: string;
  response_length: number;
  round_number: number;
  round_status: string;
  started_at: string;
  time_to_first_token: number;
  time_to_last_token: number;
  tool_calls: number;
  tool_call_errors: number;
  tools_invoked: string[];
  workflow_execution_id?: string;
}

/** How a human resolved a HITL prompt. */
export type PromptResponseOutcomeValue =
  | 'accepted'
  | 'declined'
  | 'authorized'
  | 'authorization_declined'
  | 'answered'
  | 'skipped';

export interface ReportExecutionCompleteParams {
  agent_id: string;
  attachments?: string[];
  conversation_id?: string;
  conversation_kind: TelemetryConversationKind;
  parent_conversation_id?: string;
  execution_id?: string;
  round_id: string;
  round_number: number;
  execution_index: number;
  trigger: 'user_message' | 'prompt_response';
  outcome: 'responded' | 'prompt_requested';
  input_tokens: number;
  cached_input_tokens?: number;
  reasoning_tokens?: number;
  models?: string[];
  models_count?: number;
  llm_calls: number;
  output_tokens: number;
  model?: string;
  model_provider?: string;
  started_at: string;
  time_to_first_token: number;
  time_to_last_token: number;
  tool_calls: number;
  tool_call_errors: number;
  tools_invoked: string[];
  message_length: number;
  response_length: number;
  prompt_count?: number;
  prompt_types?: string[];
  prompt_response_types?: string[];
  prompt_response_outcomes?: PromptResponseOutcomeValue[];
  human_latency_ms?: number;
}

export interface ReportRoundErrorParams {
  error_type: string;
  error_message: string;
  model_provider?: string;
  conversation_id?: string;
  execution_id?: string;
  origin?: TelemetryConversationOrigin;
  agent_id: string;
  round_id?: string;
  workflow_execution_id?: string;
}

/** One template field a write changed. */
export interface ConversationFieldChange {
  /** The template field whose value changed; the template opts it in with `report_changes`. */
  field: string;
  /** One of the field's options, or `unrecognized`. Absent on a create, or when the template was just applied. */
  previous_value?: string;
  /** One of the field's options, or `unrecognized`. Absent when the write cleared the field. */
  next_value?: string;
}

export interface ReportConversationFieldsChangedParams {
  conversation_id: string;
  template_id: string;
  source: ConversationWriteSource;
  change_kind: 'created' | 'updated';
  /** The changed fields as a record of field name to `true`; the same fields as `changes`. */
  changed_fields: Record<string, true>;
  /** One entry per changed field, with its values. */
  changes: ConversationFieldChange[];
}

/** Where a thread was started from: a message action, the `/thread` command, or neither. */
export type ThreadEntryPoint = 'message' | 'command' | 'api';

export interface ReportThreadCreatedParams {
  thread_id: string;
  parent_conversation_id: string;
  agent_id: string;
  entry_point: ThreadEntryPoint;
  /** How many of the parent's rounds the thread copied. */
  cut_round_number: number;
}

export interface ReportAgentCreatedParams {
  agent_id: string;
  tool_ids: string[];
}

export interface ReportAgentUpdatedParams {
  agent_id: string;
  tool_ids: string[];
}

export interface ReportToolCreatedParams {
  tool_id: string;
  tool_type: string;
}

/** Origin of a skill: `custom` for user-created via the public API, `plugin` for plugin-bundled. */
export type SkillCreationOrigin = 'custom' | 'plugin';

/** Origin of a skill at invocation time: `builtin`, `custom` (user-created), or `plugin` (plugin-installed). */
export type SkillInvocationOrigin = 'builtin' | 'custom' | 'plugin';

/**
 * Solution area a skill belongs to. Built-in skills are classified by their `basePath`.
 * Custom (user-created) skills are reported as `custom`. Plugin-backed skills are
 * reported as `plugin`. `unknown` is reserved for built-ins whose `basePath` does not
 * match any known prefix.
 */
export type SkillSolutionArea =
  | 'security'
  | 'observability'
  | 'ml'
  | 'search'
  | 'platform'
  | 'custom'
  | 'plugin'
  | 'unknown';

/** Telemetry params reported when a user-created skill is created. */
export interface ReportSkillCreatedParams {
  /**
   * Identifier of the created skill, normalized for privacy. Custom skills are
   * reported as `custom-<sha256_prefix>`; plugin-bundled creates as
   * `plugin-<plugin_id_hash>-<sha256_prefix>`.
   */
  skill_id: string;
  /** Optional origin (`custom` for direct API creates, `plugin` for plugin-bundled creates). */
  origin?: SkillCreationOrigin;
  /** Deduplicated, normalized tool IDs included in the created skill. */
  tool_ids: string[];
}

/** Telemetry params reported when a user-created skill is updated. */
export interface ReportSkillUpdatedParams {
  /**
   * Identifier of the updated skill, normalized for privacy. Custom skills are
   * reported as `custom-<sha256_prefix>`; plugin-bundled updates as
   * `plugin-<plugin_id_hash>-<sha256_prefix>`.
   */
  skill_id: string;
  /** Optional origin (`custom` for direct API updates, `plugin` for plugin-bundled updates). */
  origin?: SkillCreationOrigin;
  /** Deduplicated, normalized tool IDs included in the updated skill. */
  tool_ids: string[];
}

/** Telemetry params reported when a user-created skill is deleted. */
export interface ReportSkillDeletedParams {
  /**
   * Identifier of the deleted skill, normalized for privacy. Custom skills are
   * reported as `custom-<sha256_prefix>`; plugin-bundled deletes as
   * `plugin-<plugin_id_hash>-<sha256_prefix>`.
   */
  skill_id: string;
  /** Optional origin (`custom` for direct API deletes, `plugin` for plugin-bundled deletes). */
  origin?: SkillCreationOrigin;
}

/** Telemetry params reported when a skill is invoked (loaded into the active tool set). */
export interface ReportSkillInvokedParams {
  /**
   * ID of the invoked skill. Built-in skills keep their ID; custom skills are reported as
   * `custom-<sha256_prefix>`; plugin-backed skills as `plugin-<plugin_id_hash>-<sha256_prefix>`.
   */
  skill_id: string;
  /** Where this skill came from. */
  origin: SkillInvocationOrigin;
  /** Solution area derived from the skill's `basePath` (built-ins) or origin. */
  solution_area: SkillSolutionArea;
  /** Normalized plugin ID. Present when `origin === 'plugin'`. */
  plugin_id?: string;
  /** Normalized agent ID running this skill, when known. */
  agent_id?: string;
  /** Conversation ID, when known. */
  conversation_id?: string;
  /** Agent execution ID, when known. */
  execution_id?: string;
  /** Number of tools dynamically registered by this skill load. */
  tool_count: number;
}

/** Telemetry params reported when a custom plugin is imported (URL or upload). */
export interface ReportPluginImportedParams {
  /** Normalized plugin ID. */
  plugin_id: string;
  /** Where the plugin came from. */
  source_type: 'url' | 'upload';
  /** Number of persisted skills bundled with the plugin. */
  skill_count: number;
}

export interface ReportToolCallSuccessParams {
  tool_id: string;
  tool_call_id: string;
  source: string;
  agent_id?: string;
  conversation_id?: string;
  execution_id?: string;
  origin?: TelemetryConversationOrigin;
  model?: string;
  result_types: string[];
  result_bytes?: number;
  result_truncated?: boolean;
  duration_ms: number;
}

export interface ReportToolCallErrorParams {
  tool_id: string;
  tool_call_id: string;
  source: string;
  agent_id?: string;
  conversation_id?: string;
  execution_id?: string;
  origin?: TelemetryConversationOrigin;
  model?: string;
  error_type: string;
  error_message: string;
  duration_ms: number;
}

export interface ReportManageEntityListViewParams {
  entity_type: string;
  entity_count: number;
}

export interface ReportUsedByWarningShownParams {
  entity_type: string;
  agent_count: number;
}

export interface ReportUsedByWarningProceededParams {
  entity_type: string;
  agent_count: number;
}

export interface ReportInappChatOpenParams {
  agent_id: string;
  kibana_app?: string;
  agent_count?: number;
}

export type FullscreenEntryPointSource = 'inapp_escalation' | 'direct' | 'bookmark' | 'redirect';

export interface ReportFullscreenEntryPointParams {
  agent_id: string;
  conversation_id: string;
  source: FullscreenEntryPointSource;
}

export interface ReportHitlPromptShownParams {
  prompt_id: string;
  total_questions: number;
  conversation_id?: string;
  agent_id?: string;
}

export type HitlQuestionAnsweredOutcome = 'answered' | 'skipped';

export interface ReportHitlQuestionAnsweredParams {
  prompt_id: string;
  conversation_id?: string;
  agent_id?: string;
  question_index: number;
  is_multi_select: boolean;
  outcome: HitlQuestionAnsweredOutcome;
  used_custom_text: boolean;
  selected_option_count: number;
}

export interface ReportFeedbackSubmittedParams {
  /** Execution ID of the round that received feedback */
  execution_id: string;
  conversation_id?: string;
  /** up or down */
  vote: string;
  /** Predefined chip IDs selected by the user */
  chips: string[];
  /**
   * Free-text comment from the user. Only sent when non-empty.
   * The modal disclosure names Elastic as the recipient and links to the
   * Elastic Privacy Statement (https://www.elastic.co/legal/privacy-statement).
   */
  comment?: string;
  /** OTel trace ID of the round — correlates with traces-* and round_complete events */
  trace_id?: string;
  /** LLM connector used for this round */
  connector_id?: string;
  /** Model identifier */
  model?: string;
  /** Agent ID */
  agent_id?: string;
  /** Tool IDs called during the round */
  tool_names?: string[];
  /** Total input tokens used */
  input_tokens?: number;
  /** Total output tokens generated */
  output_tokens?: number;
  /** Number of LLM API calls made during the round */
  llm_calls?: number;
}

export interface ReportFeedbackRetractedParams {
  /** Execution ID of the round whose feedback was retracted */
  execution_id: string;
  conversation_id?: string;
  /** OTel trace ID of the round */
  trace_id?: string;
  /** LLM connector used for this round */
  connector_id?: string;
  /** Model identifier */
  model?: string;
  /** Agent ID */
  agent_id?: string;
  /** Tool IDs called during the round */
  tool_names?: string[];
  /** Total input tokens used */
  input_tokens?: number;
  /** Total output tokens generated */
  output_tokens?: number;
  /** Number of LLM API calls made during the round */
  llm_calls?: number;
}

export type CompactionTrigger = 'forced' | 'round_start' | 'proactive';

export interface ReportCompactionTriggeredParams {
  agent_id: string;
  execution_id?: string;
  trigger: CompactionTrigger;
  token_count_before: number;
  token_count_after: number;
  summarized_cycle_count: number;
  model_id: string;
}

/** How the execution that stored the conversation ended. */
export type ConversationSnapshotOutcome = 'responded' | 'prompt_requested' | 'failed' | 'aborted';

export interface ReportConversationSnapshotParams {
  agent_id: string;
  conversation_id: string;
  conversation_kind: TelemetryConversationKind;
  parent_conversation_id?: string;
  execution_id: string;
  outcome: ConversationSnapshotOutcome;
  round_count: number;
  event_count: number;
  attachment_version_count: number;
  tool_call_count: number;
  truncated_tool_result_count: number;
  tool_results_bytes: number;
  max_tool_result_bytes: number;
  rounds_bytes: number;
  events_bytes: number;
  attachments_bytes: number;
  state_bytes: number;
  total_bytes: number;
}

export interface AgentBuilderTelemetryEventsMap {
  [AGENT_BUILDER_EVENT_TYPES.OptInAction]: ReportOptInActionParams;
  [AGENT_BUILDER_EVENT_TYPES.OptOut]: ReportOptOutParams;
  [AGENT_BUILDER_EVENT_TYPES.UiClick]: ReportUiClickParams;
  [AGENT_BUILDER_EVENT_TYPES.AddToChatClicked]: ReportAddToChatClickedParams;
  [AGENT_BUILDER_EVENT_TYPES.FileAdded]: ReportFileAddedParams;
  [AGENT_BUILDER_EVENT_TYPES.FileUploadFinished]: ReportFileUploadFinishedParams;
  [AGENT_BUILDER_EVENT_TYPES.FileRejected]: ReportFileRejectedParams;
  /** Fired once per PDF read on the server, for success and for read errors. Not for damaged files or stopped reads. */
  [AGENT_BUILDER_EVENT_TYPES.DocumentRead]: ReportDocumentReadParams;
  [AGENT_BUILDER_EVENT_TYPES.AgentCreated]: ReportAgentCreatedParams;
  [AGENT_BUILDER_EVENT_TYPES.AgentUpdated]: ReportAgentUpdatedParams;
  [AGENT_BUILDER_EVENT_TYPES.ToolCreated]: ReportToolCreatedParams;
  /** Fired when a user-created skill is created. */
  [AGENT_BUILDER_EVENT_TYPES.SkillCreated]: ReportSkillCreatedParams;
  /** Fired when a user-created skill is updated. */
  [AGENT_BUILDER_EVENT_TYPES.SkillUpdated]: ReportSkillUpdatedParams;
  /** Fired when a user-created skill is deleted. */
  [AGENT_BUILDER_EVENT_TYPES.SkillDeleted]: ReportSkillDeletedParams;
  /** Fired when a skill is invoked (its tools are dynamically registered for the agent). */
  [AGENT_BUILDER_EVENT_TYPES.SkillInvoked]: ReportSkillInvokedParams;
  /** Fired when a custom plugin is imported. */
  [AGENT_BUILDER_EVENT_TYPES.PluginImported]: ReportPluginImportedParams;
  [AGENT_BUILDER_EVENT_TYPES.RoundComplete]: ReportRoundCompleteParams;
  [AGENT_BUILDER_EVENT_TYPES.ExecutionComplete]: ReportExecutionCompleteParams;
  [AGENT_BUILDER_EVENT_TYPES.RoundError]: ReportRoundErrorParams;
  [AGENT_BUILDER_EVENT_TYPES.ToolCallSuccess]: ReportToolCallSuccessParams;
  [AGENT_BUILDER_EVENT_TYPES.ToolCallError]: ReportToolCallErrorParams;
  [AGENT_BUILDER_EVENT_TYPES.ManageEntityListView]: ReportManageEntityListViewParams;
  [AGENT_BUILDER_EVENT_TYPES.UsedByWarningShown]: ReportUsedByWarningShownParams;
  [AGENT_BUILDER_EVENT_TYPES.UsedByWarningProceeded]: ReportUsedByWarningProceededParams;
  [AGENT_BUILDER_EVENT_TYPES.InappChatOpen]: ReportInappChatOpenParams;
  [AGENT_BUILDER_EVENT_TYPES.FullscreenEntryPoint]: ReportFullscreenEntryPointParams;
  [AGENT_BUILDER_EVENT_TYPES.HitlPromptShown]: ReportHitlPromptShownParams;
  [AGENT_BUILDER_EVENT_TYPES.HitlQuestionAnswered]: ReportHitlQuestionAnsweredParams;
  [AGENT_BUILDER_EVENT_TYPES.FeedbackSubmitted]: ReportFeedbackSubmittedParams;
  [AGENT_BUILDER_EVENT_TYPES.FeedbackRetracted]: ReportFeedbackRetractedParams;
  [AGENT_BUILDER_EVENT_TYPES.CompactionTriggered]: ReportCompactionTriggeredParams;
  /** Fired once per execution, after its terminal write has landed. */
  [AGENT_BUILDER_EVENT_TYPES.ConversationSnapshot]: ReportConversationSnapshotParams;
  /** Fired once per write that changed a template field opted in with `report_changes`. */
  [AGENT_BUILDER_EVENT_TYPES.ConversationFieldsChanged]: ReportConversationFieldsChangedParams;
  /** Fired once per thread, after it is stored and recorded on its parent. */
  [AGENT_BUILDER_EVENT_TYPES.ThreadCreated]: ReportThreadCreatedParams;
}

export type AgentBuilderTelemetryEvent =
  | EventTypeOpts<ReportOptInActionParams>
  | EventTypeOpts<ReportOptOutParams>
  | EventTypeOpts<ReportUiClickParams>
  | EventTypeOpts<ReportAddToChatClickedParams>
  | EventTypeOpts<ReportFileAddedParams>
  | EventTypeOpts<ReportFileUploadFinishedParams>
  | EventTypeOpts<ReportFileRejectedParams>
  | EventTypeOpts<ReportDocumentReadParams>
  | EventTypeOpts<ReportAgentCreatedParams>
  | EventTypeOpts<ReportAgentUpdatedParams>
  | EventTypeOpts<ReportToolCreatedParams>
  | EventTypeOpts<ReportSkillCreatedParams>
  | EventTypeOpts<ReportSkillUpdatedParams>
  | EventTypeOpts<ReportSkillDeletedParams>
  | EventTypeOpts<ReportSkillInvokedParams>
  | EventTypeOpts<ReportPluginImportedParams>
  | EventTypeOpts<ReportRoundCompleteParams>
  | EventTypeOpts<ReportExecutionCompleteParams>
  | EventTypeOpts<ReportRoundErrorParams>
  | EventTypeOpts<ReportConversationFieldsChangedParams>
  | EventTypeOpts<ReportThreadCreatedParams>
  | EventTypeOpts<ReportToolCallSuccessParams>
  | EventTypeOpts<ReportToolCallErrorParams>
  | EventTypeOpts<ReportManageEntityListViewParams>
  | EventTypeOpts<ReportUsedByWarningShownParams>
  | EventTypeOpts<ReportUsedByWarningProceededParams>
  | EventTypeOpts<ReportInappChatOpenParams>
  | EventTypeOpts<ReportFullscreenEntryPointParams>
  | EventTypeOpts<ReportHitlPromptShownParams>
  | EventTypeOpts<ReportHitlQuestionAnsweredParams>
  | EventTypeOpts<ReportFeedbackSubmittedParams>
  | EventTypeOpts<ReportFeedbackRetractedParams>
  | EventTypeOpts<ReportCompactionTriggeredParams>
  | EventTypeOpts<ReportConversationSnapshotParams>;
// Type union of all event type strings for use in union types
export type AgentBuilderEventTypes =
  | typeof AGENT_BUILDER_EVENT_TYPES.OptInAction
  | typeof AGENT_BUILDER_EVENT_TYPES.OptOut
  | typeof AGENT_BUILDER_EVENT_TYPES.UiClick
  | typeof AGENT_BUILDER_EVENT_TYPES.AddToChatClicked
  | typeof AGENT_BUILDER_EVENT_TYPES.FileAdded
  | typeof AGENT_BUILDER_EVENT_TYPES.FileUploadFinished
  | typeof AGENT_BUILDER_EVENT_TYPES.FileRejected
  | typeof AGENT_BUILDER_EVENT_TYPES.DocumentRead
  | typeof AGENT_BUILDER_EVENT_TYPES.AgentCreated
  | typeof AGENT_BUILDER_EVENT_TYPES.AgentUpdated
  | typeof AGENT_BUILDER_EVENT_TYPES.ToolCreated
  | typeof AGENT_BUILDER_EVENT_TYPES.SkillCreated
  | typeof AGENT_BUILDER_EVENT_TYPES.SkillUpdated
  | typeof AGENT_BUILDER_EVENT_TYPES.SkillDeleted
  | typeof AGENT_BUILDER_EVENT_TYPES.SkillInvoked
  | typeof AGENT_BUILDER_EVENT_TYPES.PluginImported
  | typeof AGENT_BUILDER_EVENT_TYPES.RoundComplete
  | typeof AGENT_BUILDER_EVENT_TYPES.ExecutionComplete
  | typeof AGENT_BUILDER_EVENT_TYPES.RoundError
  | typeof AGENT_BUILDER_EVENT_TYPES.ConversationFieldsChanged
  | typeof AGENT_BUILDER_EVENT_TYPES.ThreadCreated
  | typeof AGENT_BUILDER_EVENT_TYPES.ToolCallSuccess
  | typeof AGENT_BUILDER_EVENT_TYPES.ToolCallError
  | typeof AGENT_BUILDER_EVENT_TYPES.ManageEntityListView
  | typeof AGENT_BUILDER_EVENT_TYPES.UsedByWarningShown
  | typeof AGENT_BUILDER_EVENT_TYPES.UsedByWarningProceeded
  | typeof AGENT_BUILDER_EVENT_TYPES.InappChatOpen
  | typeof AGENT_BUILDER_EVENT_TYPES.FullscreenEntryPoint
  | typeof AGENT_BUILDER_EVENT_TYPES.HitlPromptShown
  | typeof AGENT_BUILDER_EVENT_TYPES.HitlQuestionAnswered
  | typeof AGENT_BUILDER_EVENT_TYPES.FeedbackSubmitted
  | typeof AGENT_BUILDER_EVENT_TYPES.FeedbackRetracted
  | typeof AGENT_BUILDER_EVENT_TYPES.CompactionTriggered
  | typeof AGENT_BUILDER_EVENT_TYPES.ConversationSnapshot;

const OPT_IN_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.OptInAction,
  schema: {
    action: {
      type: 'keyword',
      _meta: {
        description:
          'Action taken in the opt-in flow (step_reached|confirmation_shown|confirmed|canceled)',
        optional: false,
      },
    },
    source: {
      type: 'keyword',
      _meta: {
        description:
          'Source of the opt-in action (security_settings_menu|stack_management|security_ab_tour|agent_builder_nav_control)',
        optional: false,
      },
    },
    announcement_variant: {
      type: 'keyword',
      _meta: {
        description: 'Agent Builder announcement modal variant (1a|1b|2a)',
        optional: true,
      },
    },
    had_prior_ai_assistant_usage: {
      type: 'boolean',
      _meta: {
        description: 'Whether the user had prior AI Assistant conversations in the current space',
        optional: true,
      },
    },
  },
};

const OPT_OUT_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.OptOut,
  schema: {
    source: {
      type: 'keyword',
      _meta: {
        description:
          'Source of the opt-out action (security_settings_menu|stack_management|agent_builder_nav_control)',
        optional: false,
      },
    },
    announcement_variant: {
      type: 'keyword',
      _meta: {
        description: 'Agent Builder announcement modal variant (1a|1b|2a)',
        optional: true,
      },
    },
    had_prior_ai_assistant_usage: {
      type: 'boolean',
      _meta: {
        description: 'Whether the user had prior AI Assistant conversations in the current space',
        optional: true,
      },
    },
  },
};

const UI_CLICK_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.UiClick,
  schema: {
    ebt_element: {
      type: 'keyword',
      _meta: {
        description:
          'Primary click identity from data-ebt-element (nearest ancestor from the interactive element upward)',
        optional: false,
      },
    },
    ebt_action: {
      type: 'keyword',
      _meta: {
        description: 'Optional data-ebt-action from DOM',
        optional: true,
      },
    },
    ebt_detail: {
      type: 'keyword',
      _meta: {
        description: 'Optional data-ebt-detail from DOM',
        optional: true,
      },
    },
    element_kind: {
      type: 'keyword',
      _meta: {
        description: 'Kind of activated control (button|link|role_button|input_button|other)',
        optional: false,
      },
    },
  },
};

const ADD_TO_CHAT_CLICKED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.AddToChatClicked,
  schema: {
    pathway: {
      type: 'keyword',
      _meta: {
        description:
          'Pathway where Add to Chat was clicked (alerts_flyout|entity_flyout|rules_table|rule_creation|attack_discovery|other)',
        optional: false,
      },
    },
    attachments: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description: 'Type of attachment',
        },
      },
      _meta: {
        description: 'Types of attachments',
        optional: true,
      },
    },
    item_count: {
      type: 'integer',
      _meta: {
        description: 'Number of items added via bulk add-to-chat. Absent for single-item pathways.',
        optional: true,
      },
    },
  },
};

const FILE_ADDED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.FileAdded,
  schema: {
    mime_type: {
      type: 'keyword',
      _meta: {
        description: 'MIME type of the added file',
        optional: false,
      },
    },
    file_size: {
      type: 'long',
      _meta: {
        description: 'Size in bytes of the added file',
        optional: false,
      },
    },
  },
};

const FILE_UPLOAD_FINISHED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.FileUploadFinished,
  schema: {
    outcome: {
      type: 'keyword',
      _meta: {
        description:
          'How the upload or read of an added file ended (success|failed|cancelled). Sent once per file_added event.',
        optional: false,
      },
    },
    mime_type: {
      type: 'keyword',
      _meta: {
        description: 'MIME type of the file',
        optional: false,
      },
    },
    file_size: {
      type: 'long',
      _meta: {
        description: 'Size in bytes of the file',
        optional: false,
      },
    },
    reason: {
      type: 'keyword',
      _meta: {
        description:
          'Why the upload failed (upload_error|invalid_content|text_too_long). Only for outcome failed.',
        optional: true,
      },
    },
  },
};

const FILE_REJECTED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.FileRejected,
  schema: {
    reason: {
      type: 'keyword',
      _meta: {
        description:
          'Why the file was refused before it was added (invalid_type|too_large|too_many|text_too_long|agent_running|model_unsupported). agent_running: pasted, dropped or picked while the agent answers. model_unsupported: an image pasted, dropped or picked while the model in use cannot read images.',
        optional: false,
      },
    },
    mime_type: {
      type: 'keyword',
      _meta: {
        description: 'MIME type of the rejected file. Empty when the browser does not know it.',
        optional: false,
      },
    },
    file_size: {
      type: 'long',
      _meta: {
        description: 'Size in bytes of the rejected file',
        optional: false,
      },
    },
  },
};

const DOCUMENT_READ_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.DocumentRead,
  schema: {
    outcome: {
      type: 'keyword',
      _meta: {
        description:
          'Result of reading the document on the server (success|not_available|no_text|extraction_failed|timeout|text_too_long). not_available: the deployment has no document reader. no_text: the read worked but returned no text, for example a scanned PDF.',
        optional: false,
      },
    },
    mime_type: {
      type: 'keyword',
      _meta: {
        description: 'MIME type of the document',
        optional: false,
      },
    },
    file_size: {
      type: 'long',
      _meta: {
        description: 'Size in bytes of the document',
        optional: false,
      },
    },
    duration_ms: {
      type: 'long',
      _meta: {
        description:
          'Time of the text extraction call in milliseconds. Absent when the reader was not called.',
        optional: true,
      },
    },
    text_length: {
      type: 'long',
      _meta: {
        description: 'Length of the extracted text in characters. 0 when no text was extracted.',
        optional: false,
      },
    },
  },
};

const AGENT_CREATED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.AgentCreated,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the created agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    tool_ids: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description:
            'Tool ID included in the created agent (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        },
      },
      _meta: {
        description:
          'Tool IDs included in the created agent (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>"). This is a de-duplicated list of tool IDs (one entry per tool, not per invocation).',
        optional: false,
      },
    },
  },
};

const AGENT_UPDATED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.AgentUpdated,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the updated agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    tool_ids: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description:
            'Tool ID included in the updated agent (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        },
      },
      _meta: {
        description:
          'Tool IDs included in the updated agent (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>"). This is a de-duplicated list of tool IDs (one entry per tool, not per invocation).',
        optional: false,
      },
    },
  },
};

const TOOL_CREATED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ToolCreated,
  schema: {
    tool_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the created tool (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    tool_type: {
      type: 'keyword',
      _meta: {
        description: 'Type of tool created (esql|index_search|workflow|mcp|...)',
        optional: false,
      },
    },
  },
};

const SKILL_CREATED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.SkillCreated,
  schema: {
    skill_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the created skill (normalized: custom skills become "custom-<sha256_prefix>", plugin-bundled creates become "plugin-<plugin_id_hash>-<sha256_prefix>")',
        optional: false,
      },
    },
    origin: {
      type: 'keyword',
      _meta: {
        description:
          'Origin of the created skill (custom for direct API creates, plugin for plugin-bundled creates)',
        optional: true,
      },
    },
    tool_ids: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description:
            'Tool ID included in the created skill (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        },
      },
      _meta: {
        description:
          'Tool IDs included in the created skill (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>"). This is a de-duplicated list of tool IDs (one entry per tool, not per invocation).',
        optional: false,
      },
    },
  },
};

const SKILL_UPDATED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.SkillUpdated,
  schema: {
    skill_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the updated skill (normalized: custom skills become "custom-<sha256_prefix>", plugin-bundled updates become "plugin-<plugin_id_hash>-<sha256_prefix>")',
        optional: false,
      },
    },
    origin: {
      type: 'keyword',
      _meta: {
        description:
          'Origin of the updated skill (custom for direct API updates, plugin for plugin-bundled updates)',
        optional: true,
      },
    },
    tool_ids: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description:
            'Tool ID included in the updated skill (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        },
      },
      _meta: {
        description:
          'Tool IDs included in the updated skill (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>"). This is a de-duplicated list of tool IDs (one entry per tool, not per invocation).',
        optional: false,
      },
    },
  },
};

const SKILL_DELETED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.SkillDeleted,
  schema: {
    skill_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the deleted skill (normalized: custom skills become "custom-<sha256_prefix>", plugin-bundled deletes become "plugin-<plugin_id_hash>-<sha256_prefix>")',
        optional: false,
      },
    },
    origin: {
      type: 'keyword',
      _meta: {
        description:
          'Origin of the deleted skill (custom for direct API deletes, plugin for plugin-bundled deletes)',
        optional: true,
      },
    },
  },
};

const SKILL_INVOKED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.SkillInvoked,
  schema: {
    skill_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the invoked skill (normalized: built-in skills keep ID, custom skills become "custom-<sha256_prefix>", plugin-backed skills become "plugin-<plugin_id_hash>-<sha256_prefix>")',
        optional: false,
      },
    },
    origin: {
      type: 'keyword',
      _meta: {
        description: 'Origin of the invoked skill (builtin|custom|plugin)',
        optional: false,
      },
    },
    solution_area: {
      type: 'keyword',
      _meta: {
        description:
          'Solution area the skill belongs to (security|observability|search|platform|custom|plugin|unknown)',
        optional: false,
      },
    },
    plugin_id: {
      type: 'keyword',
      _meta: {
        description: 'Normalized plugin ID, present when origin is "plugin"',
        optional: true,
      },
    },
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent invoking the skill (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: true,
      },
    },
    conversation_id: {
      type: 'keyword',
      _meta: {
        description: 'Conversation ID',
        optional: true,
      },
    },
    execution_id: {
      type: 'keyword',
      _meta: {
        description: 'Agent execution ID',
        optional: true,
      },
    },
    tool_count: {
      type: 'integer',
      _meta: {
        description: 'Number of tools dynamically registered by this skill load',
        optional: false,
      },
    },
  },
};

const PLUGIN_IMPORTED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.PluginImported,
  schema: {
    plugin_id: {
      type: 'keyword',
      _meta: {
        description: 'Normalized plugin ID (custom-<sha256_prefix>)',
        optional: false,
      },
    },
    source_type: {
      type: 'keyword',
      _meta: {
        description: 'Where the plugin came from (url|upload)',
        optional: false,
      },
    },
    skill_count: {
      type: 'integer',
      _meta: {
        description: 'Number of persisted skills bundled with the plugin',
        optional: false,
      },
    },
  },
};

const ROUND_COMPLETE_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.RoundComplete,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    attachments: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description: 'Type of attachment',
        },
      },
      _meta: {
        description: 'Types of attachments',
        optional: true,
      },
    },
    conversation_id: {
      type: 'keyword',
      _meta: {
        description: 'Conversation ID',
        optional: true,
      },
    },
    conversation_kind: {
      type: 'keyword',
      _meta: {
        description: CONVERSATION_KIND_DESCRIPTION,
        optional: false,
      },
    },
    parent_conversation_id: {
      type: 'keyword',
      _meta: {
        description: PARENT_CONVERSATION_ID_DESCRIPTION,
        optional: true,
      },
    },
    execution_id: {
      type: 'keyword',
      _meta: {
        description: 'Execution ID',
        optional: true,
      },
    },
    origin: {
      type: 'keyword',
      _meta: {
        description: CONVERSATION_ORIGIN_DESCRIPTION,
        optional: true,
      },
    },
    workflow_execution_id: {
      type: 'keyword',
      _meta: {
        description: ROUND_WORKFLOW_EXECUTION_ID_DESCRIPTION,
        optional: true,
      },
    },
    input_tokens: {
      type: 'integer',
      _meta: {
        description: 'Total number of input tokens sent during this round',
        optional: false,
      },
    },
    cached_input_tokens: {
      type: 'integer',
      _meta: {
        description:
          'Number of input tokens served from cache during this round (subset of input_tokens), when reported by the provider',
        optional: true,
      },
    },
    reasoning_tokens: {
      type: 'integer',
      _meta: {
        description:
          'Number of reasoning (thinking) tokens during this round (subset of output_tokens), when reported by the provider',
        optional: true,
      },
    },
    models: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'Model identifier used during this round' },
      },
      _meta: {
        description:
          'Distinct models that served the LLM calls of this round, when the per-model breakdown is available',
        optional: true,
      },
    },
    models_count: {
      type: 'integer',
      _meta: {
        description:
          'Number of distinct models in `models` (not the number of connectors: connectors serving the same model count once)',
        optional: true,
      },
    },
    llm_calls: {
      type: 'integer',
      _meta: {
        description: 'Number of LLM calls performed during this round',
        optional: false,
      },
    },
    output_tokens: {
      type: 'integer',
      _meta: {
        description: 'Total number of output tokens received during this round',
        optional: false,
      },
    },
    round_id: {
      type: 'keyword',
      _meta: {
        description: 'Unique ID of the conversation round',
        optional: false,
      },
    },
    message_length: {
      type: 'integer',
      _meta: {
        description: 'Length of the user message in characters',
        optional: false,
      },
    },
    model: {
      type: 'keyword',
      _meta: {
        description: 'The exact model used, if available',
        optional: true,
      },
    },
    model_provider: {
      type: 'keyword',
      _meta: {
        description: 'LLM model provider (OpenAI|Google|Anthropic|Elastic)',
        optional: true,
      },
    },
    response_length: {
      type: 'integer',
      _meta: {
        description: 'Length of the LLM response in characters',
        optional: false,
      },
    },
    round_number: {
      type: 'integer',
      _meta: {
        description: 'Round number in the conversation',
        optional: false,
      },
    },
    round_status: {
      type: 'keyword',
      _meta: {
        description: 'Status the round was in after current execution',
        optional: false,
      },
    },
    started_at: {
      type: 'date',
      _meta: {
        description: 'When the round started',
        optional: false,
      },
    },
    time_to_first_token: {
      type: 'integer',
      _meta: {
        description: 'Time from round start to first token arrival, in ms',
        optional: false,
      },
    },
    time_to_last_token: {
      type: 'integer',
      _meta: {
        description: 'Time from round start to last token arrival, in ms',
        optional: false,
      },
    },
    tools_invoked: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description:
            'Tool ID invoked (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        },
      },
      _meta: {
        description:
          'Tool IDs invoked in the round (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>"). Intentionally includes duplicates (one entry per tool call) so counts per tool can be computed downstream by aggregating over this array.',
        optional: false,
      },
    },
    tool_calls: {
      type: 'integer',
      _meta: {
        description: 'Total number of tool calls performed in this round',
        optional: false,
      },
    },
    tool_call_errors: {
      type: 'integer',
      _meta: {
        description: 'Number of tool erroring tool calls performed in this round',
        optional: false,
      },
    },
  },
};

const EXECUTION_COMPLETE_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ExecutionComplete,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    attachments: {
      type: 'array',
      items: { type: 'keyword', _meta: { description: 'Type of attachment' } },
      _meta: { description: 'Types of attachments', optional: true },
    },
    conversation_id: {
      type: 'keyword',
      _meta: { description: 'Conversation ID', optional: true },
    },
    conversation_kind: {
      type: 'keyword',
      _meta: { description: CONVERSATION_KIND_DESCRIPTION, optional: false },
    },
    parent_conversation_id: {
      type: 'keyword',
      _meta: { description: PARENT_CONVERSATION_ID_DESCRIPTION, optional: true },
    },
    execution_id: {
      type: 'keyword',
      _meta: {
        description:
          'Agent run ID for the converse call. Not the timeline execution ID: identify an execution as round_id + execution_index.',
        optional: true,
      },
    },
    round_id: {
      type: 'keyword',
      _meta: { description: 'ID of the round this execution belongs to', optional: false },
    },
    round_number: {
      type: 'integer',
      _meta: {
        description: 'Position of the round in the conversation (1-based)',
        optional: false,
      },
    },
    execution_index: {
      type: 'integer',
      _meta: {
        description:
          'Position of this execution within the round. 0 is the initial run; k is the k-th resume after a human-in-the-loop pause.',
        optional: false,
      },
    },
    trigger: {
      type: 'keyword',
      _meta: {
        description: 'What started this execution: user_message or prompt_response',
        optional: false,
      },
    },
    outcome: {
      type: 'keyword',
      _meta: {
        description:
          'How this execution ended: responded (the round is finished) or prompt_requested (paused for human input)',
        optional: false,
      },
    },
    input_tokens: {
      type: 'integer',
      _meta: { description: 'Input tokens used by this execution alone', optional: false },
    },
    cached_input_tokens: {
      type: 'integer',
      _meta: {
        description: 'Input tokens served from cache in this execution, a subset of input_tokens',
        optional: true,
      },
    },
    reasoning_tokens: {
      type: 'integer',
      _meta: {
        description:
          'Reasoning (thinking) tokens in this execution, a subset of output_tokens, when reported by the provider',
        optional: true,
      },
    },
    models: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'Model identifier used during this execution' },
      },
      _meta: {
        description:
          'Distinct models that served the LLM calls of this execution, when the per-model breakdown is available',
        optional: true,
      },
    },
    models_count: {
      type: 'integer',
      _meta: {
        description:
          'Number of distinct models in `models` (not the number of connectors: connectors serving the same model count once)',
        optional: true,
      },
    },
    output_tokens: {
      type: 'integer',
      _meta: { description: 'Output tokens produced by this execution alone', optional: false },
    },
    llm_calls: {
      type: 'integer',
      _meta: { description: 'LLM calls made by this execution alone', optional: false },
    },
    model: {
      type: 'keyword',
      _meta: { description: 'Model used for this execution', optional: true },
    },
    model_provider: {
      type: 'keyword',
      _meta: { description: 'Provider of the model used for this execution', optional: true },
    },
    started_at: {
      type: 'date',
      _meta: { description: 'When this execution started', optional: false },
    },
    time_to_first_token: {
      type: 'integer',
      _meta: { description: 'Time to first token for this execution, in ms', optional: false },
    },
    time_to_last_token: {
      type: 'integer',
      _meta: { description: 'Time to last token for this execution, in ms', optional: false },
    },
    tools_invoked: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description:
            'Tool ID invoked (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        },
      },
      _meta: {
        description:
          'Tool IDs invoked in this execution. Intentionally includes duplicates (one entry per tool call) so counts per tool can be computed downstream by aggregating over this array.',
        optional: false,
      },
    },
    tool_calls: {
      type: 'integer',
      _meta: { description: 'Tool calls performed in this execution', optional: false },
    },
    tool_call_errors: {
      type: 'integer',
      _meta: {
        description: 'Tool calls that returned only errors in this execution',
        optional: false,
      },
    },
    message_length: {
      type: 'integer',
      _meta: {
        description:
          "Length of the round's user message. Carried on every execution of the round, since a resume has no user message of its own.",
        optional: false,
      },
    },
    response_length: {
      type: 'integer',
      _meta: {
        description: "Length of this execution's assistant response; 0 when it paused",
        optional: false,
      },
    },
    prompt_count: {
      type: 'integer',
      _meta: {
        description: 'Number of prompts this execution paused on, when outcome is prompt_requested',
        optional: true,
      },
    },
    prompt_types: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'confirmation, authorization or ask_user_question' },
      },
      _meta: {
        description: 'Types of the prompts this execution paused on',
        optional: true,
      },
    },
    prompt_response_types: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'confirmation, authorization or ask_user_question' },
      },
      _meta: {
        description: 'Types of the prompts this execution was resumed with',
        optional: true,
      },
    },
    prompt_response_outcomes: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description:
            'accepted, declined, authorized, authorization_declined, answered or skipped',
        },
      },
      _meta: {
        description: 'How each prompt was resolved, index-aligned with prompt_response_types',
        optional: true,
      },
    },
    human_latency_ms: {
      type: 'integer',
      _meta: {
        description:
          'Time between the pause and this resume, in ms. Absent on the initial execution and on legacy conversations, whose timeline timestamps are derived rather than measured.',
        optional: true,
      },
    },
  },
};

const ROUND_ERROR_SCHEMA: AgentBuilderTelemetryEvent['schema'] = {
  error_type: {
    type: 'keyword',
    _meta: {
      description: 'The type/name of the error that occurred',
      optional: false,
    },
  },
  error_message: {
    type: 'text',
    _meta: {
      description: 'The error message describing what went wrong',
      optional: false,
    },
  },
  round_id: {
    type: 'keyword',
    _meta: {
      description: 'Unique ID of the conversation round (when available)',
      optional: true,
    },
  },
  model_provider: {
    type: 'keyword',
    _meta: {
      description: 'LLM model provider (OpenAI|Google|Anthropic|Elastic)',
      optional: true,
    },
  },
  conversation_id: {
    type: 'keyword',
    _meta: {
      description: 'The ID of the conversation where the error occurred',
      optional: true,
    },
  },
  execution_id: {
    type: 'keyword',
    _meta: {
      description: 'Execution ID',
      optional: true,
    },
  },
  origin: {
    type: 'keyword',
    _meta: {
      description: CONVERSATION_ORIGIN_DESCRIPTION,
      optional: true,
    },
  },
  agent_id: {
    type: 'keyword',
    _meta: {
      description: 'The ID of the agent involved in the conversation',
      optional: false,
    },
  },
  workflow_execution_id: {
    type: 'keyword',
    _meta: {
      description: ROUND_WORKFLOW_EXECUTION_ID_DESCRIPTION,
      optional: true,
    },
  },
};

const ROUND_ERROR_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.RoundError,
  schema: ROUND_ERROR_SCHEMA,
};

const CONVERSATION_FIELDS_CHANGED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ConversationFieldsChanged,
  schema: {
    conversation_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the conversation whose fields changed. Usually a random UUID, but a caller may supply its own (for example, an id derived from one of its records).',
        optional: false,
      },
    },
    template_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the conversation template that declares the fields (a template registered in code, such as "investigation" or "escalation")',
        optional: false,
      },
    },
    source: {
      type: 'keyword',
      _meta: {
        description:
          'How the write reached storage: execution (an agent, through its tools), workflow (a workflow step), http_api (an HTTP route) or server_api (another plugin, through the server API)',
        optional: false,
      },
    },
    change_kind: {
      type: 'keyword',
      _meta: {
        description: 'created when the write created the conversation, otherwise updated',
        optional: false,
      },
    },
    changed_fields: {
      type: 'pass_through',
      _meta: {
        description:
          'The template fields the write changed, as a record of field name to true, for example { "status": true, "close_reason": true }. The same fields as changes, for filtering without unnesting. Only SELECT fields the template opts in with report_changes are reported, and their names never contain a dot.',
        optional: false,
      },
    },
    changes: {
      type: 'array',
      items: {
        properties: {
          field: {
            type: 'keyword',
            _meta: {
              description: 'Name of the template field that changed (a key of changed_fields)',
              optional: false,
            },
          },
          previous_value: {
            type: 'keyword',
            _meta: {
              description:
                'Value before the write: one of the options the template declares for the field, or unrecognized. Absent when the write created the conversation, applied the template, or the field had no value.',
              optional: true,
            },
          },
          next_value: {
            type: 'keyword',
            _meta: {
              description:
                'Value after the write: one of the options the template declares for the field, or unrecognized. Absent when the write cleared the field.',
              optional: true,
            },
          },
        },
      },
      _meta: {
        description:
          'One entry per changed field, with its values, in the template declaration order. A reopened Investigation reports only status: its close reason is unchanged.',
        optional: false,
      },
    },
  },
};

const THREAD_CREATED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ThreadCreated,
  schema: {
    thread_id: {
      type: 'keyword',
      _meta: {
        description: 'Conversation ID of the new thread',
        optional: false,
      },
    },
    parent_conversation_id: {
      type: 'keyword',
      _meta: {
        description: 'ID of the conversation the thread was started from',
        optional: false,
      },
    },
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    entry_point: {
      type: 'keyword',
      _meta: {
        description:
          'Where the thread was started from: a message action in the UI (message), the /thread command (command), or anything else such as the workflow step (api)',
        optional: false,
      },
    },
    cut_round_number: {
      type: 'integer',
      _meta: {
        description:
          'Number of rounds the thread copied from its parent. 0 when the parent had no completed round.',
        optional: false,
      },
    },
  },
};

const TOOL_CALL_SUCCESS_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ToolCallSuccess,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: true,
      },
    },
    conversation_id: {
      type: 'keyword',
      _meta: {
        description: 'Conversation ID',
        optional: true,
      },
    },
    execution_id: {
      type: 'keyword',
      _meta: {
        description: 'Agent execution ID',
        optional: true,
      },
    },
    origin: {
      type: 'keyword',
      _meta: {
        description: CONVERSATION_ORIGIN_DESCRIPTION,
        optional: true,
      },
    },
    tool_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the tool (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    tool_call_id: {
      type: 'keyword',
      _meta: {
        description: 'Unique ID of this tool call invocation',
        optional: false,
      },
    },
    source: {
      type: 'keyword',
      _meta: {
        description: 'Where the tool was called from (agent|user|mcp|api|unknown)',
        optional: false,
      },
    },
    model: {
      type: 'keyword',
      _meta: {
        description: 'The exact model used, if available',
        optional: true,
      },
    },
    duration_ms: {
      type: 'integer',
      _meta: {
        description: 'Duration of the tool call in milliseconds',
        optional: false,
      },
    },
    result_types: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: {
          description: 'Type of the tool result (resource|esql_results|error|other|...)',
        },
      },
      _meta: {
        description: 'Types of results returned by the tool call',
        optional: false,
      },
    },
    result_bytes: {
      type: 'long',
      _meta: {
        description:
          'Serialized size in bytes of the results the tool returned, before the storage limit. Absent for direct calls from MCP or HTTP API clients, and for calls made by another tool.',
        optional: true,
      },
    },
    result_truncated: {
      type: 'boolean',
      _meta: {
        description:
          'Whether the results exceeded the storage limit and were truncated. Absent for direct calls from MCP or HTTP API clients, and for calls made by another tool.',
        optional: true,
      },
    },
  },
};

const TOOL_CALL_ERROR_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ToolCallError,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: true,
      },
    },
    conversation_id: {
      type: 'keyword',
      _meta: {
        description: 'Conversation ID',
        optional: true,
      },
    },
    execution_id: {
      type: 'keyword',
      _meta: {
        description: 'Agent execution ID',
        optional: true,
      },
    },
    origin: {
      type: 'keyword',
      _meta: {
        description: CONVERSATION_ORIGIN_DESCRIPTION,
        optional: true,
      },
    },
    tool_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the tool (normalized: built-in tools keep ID, custom tools become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    tool_call_id: {
      type: 'keyword',
      _meta: {
        description: 'Unique ID of this tool call invocation',
        optional: false,
      },
    },
    source: {
      type: 'keyword',
      _meta: {
        description: 'Where the tool was called from (agent|user|mcp|api|unknown)',
        optional: false,
      },
    },
    model: {
      type: 'keyword',
      _meta: {
        description: 'The exact model used, if available',
        optional: true,
      },
    },
    duration_ms: {
      type: 'integer',
      _meta: {
        description: 'Duration of the tool call in milliseconds',
        optional: false,
      },
    },
    error_type: {
      type: 'keyword',
      _meta: {
        description: 'The type/name of the error that occurred',
        optional: false,
      },
    },
    error_message: {
      type: 'text',
      _meta: {
        description: 'The error message describing what went wrong',
        optional: false,
      },
    },
  },
};

const MANAGE_ENTITY_LIST_VIEW_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ManageEntityListView,
  schema: {
    entity_type: {
      type: 'keyword',
      _meta: {
        description: 'Type of entity on the list page (tool|plugin|skill|mcp_client)',
        optional: false,
      },
    },
    entity_count: {
      type: 'integer',
      _meta: { description: 'Number of entities shown in the list', optional: false },
    },
  },
};

const USED_BY_WARNING_SHOWN_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.UsedByWarningShown,
  schema: {
    entity_type: {
      type: 'keyword',
      _meta: {
        description: 'Type of entity the warning is about (tool|plugin|skill)',
        optional: false,
      },
    },
    agent_count: {
      type: 'integer',
      _meta: {
        description: 'Number of agents currently using the entity',
        optional: false,
      },
    },
  },
};

const USED_BY_WARNING_PROCEEDED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.UsedByWarningProceeded,
  schema: {
    entity_type: {
      type: 'keyword',
      _meta: {
        description:
          'Type of entity the user proceeded to modify despite the warning (tool|plugin|skill)',
        optional: false,
      },
    },
    agent_count: {
      type: 'integer',
      _meta: {
        description: 'Number of agents affected at the time the user proceeded',
        optional: false,
      },
    },
  },
};

const INAPP_CHAT_OPEN_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.InappChatOpen,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description: 'ID of the agent active when the in-app chat panel opened',
        optional: false,
      },
    },
    kibana_app: {
      type: 'keyword',
      _meta: {
        description:
          'Kibana application where the in-app chat was opened (e.g. dashboard, discover)',
        optional: true,
      },
    },
    agent_count: {
      type: 'integer',
      _meta: {
        description: 'Number of agents available to the user when the chat opened',
        optional: true,
      },
    },
  },
};

const FULLSCREEN_ENTRY_POINT_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.FullscreenEntryPoint,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: { description: 'ID of the agent in the full-screen conversation', optional: false },
    },
    conversation_id: {
      type: 'keyword',
      _meta: { description: 'ID of the conversation opened in full-screen', optional: false },
    },
    source: {
      type: 'keyword',
      _meta: {
        description:
          'How the user arrived at full-screen (inapp_escalation|direct|bookmark|redirect)',
        optional: false,
      },
    },
  },
};

const HITL_PROMPT_SHOWN_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.HitlPromptShown,
  schema: {
    prompt_id: {
      type: 'keyword',
      _meta: { description: 'Unique ID of the ask_user_question prompt', optional: false },
    },
    total_questions: {
      type: 'integer',
      _meta: { description: 'Number of questions in this prompt', optional: false },
    },
    conversation_id: {
      type: 'keyword',
      _meta: { description: 'Conversation ID', optional: true },
    },
    agent_id: {
      type: 'keyword',
      _meta: { description: 'Agent ID', optional: true },
    },
  },
};

const HITL_QUESTION_ANSWERED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.HitlQuestionAnswered,
  schema: {
    prompt_id: {
      type: 'keyword',
      _meta: { description: 'Unique ID of the ask_user_question prompt', optional: false },
    },
    conversation_id: {
      type: 'keyword',
      _meta: { description: 'Conversation ID', optional: true },
    },
    agent_id: {
      type: 'keyword',
      _meta: { description: 'Agent ID', optional: true },
    },
    question_index: {
      type: 'integer',
      _meta: {
        description: '0-based index of the question being answered/skipped',
        optional: false,
      },
    },
    is_multi_select: {
      type: 'boolean',
      _meta: { description: 'Whether the question allows multiple selections', optional: false },
    },
    outcome: {
      type: 'keyword',
      _meta: {
        description: 'How the user responded (answered|skipped)',
        optional: false,
      },
    },
    used_custom_text: {
      type: 'boolean',
      _meta: { description: 'Whether the user filled in the free-text field', optional: false },
    },
    selected_option_count: {
      type: 'integer',
      _meta: { description: 'Number of options selected (0 when skipped)', optional: false },
    },
  },
};

const FEEDBACK_SUBMITTED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.FeedbackSubmitted,
  schema: {
    execution_id: {
      type: 'keyword',
      _meta: { description: 'Execution ID of the round that received feedback', optional: false },
    },
    conversation_id: {
      type: 'keyword',
      _meta: { description: 'Conversation ID', optional: true },
    },
    vote: {
      type: 'keyword',
      _meta: { description: '"up" or "down"', optional: false },
    },
    chips: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'Selected chip ID' },
      },
      _meta: { description: 'Predefined chip IDs selected by the user', optional: false },
    },
    comment: {
      type: 'text',
      _meta: {
        description:
          'Free-text comment from the user. Only present when non-empty. ' +
          'Users are shown a disclosure before submitting.',
        optional: true,
      },
    },
    trace_id: {
      type: 'keyword',
      _meta: {
        description: 'OTel trace ID — correlates with traces-* and round_complete events',
        optional: true,
      },
    },
    connector_id: {
      type: 'keyword',
      _meta: { description: 'LLM connector used for this round', optional: true },
    },
    model: {
      type: 'keyword',
      _meta: { description: 'Model identifier', optional: true },
    },
    agent_id: {
      type: 'keyword',
      _meta: { description: 'Agent ID', optional: true },
    },
    tool_names: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'Tool ID called during the round' },
      },
      _meta: { description: 'IDs of tools called during the round', optional: true },
    },
    input_tokens: {
      type: 'long',
      _meta: { description: 'Total input tokens used', optional: true },
    },
    output_tokens: {
      type: 'long',
      _meta: { description: 'Total output tokens generated', optional: true },
    },
    llm_calls: {
      type: 'long',
      _meta: { description: 'Number of LLM API calls made during the round', optional: true },
    },
  },
};

const FEEDBACK_RETRACTED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.FeedbackRetracted,
  schema: {
    execution_id: {
      type: 'keyword',
      _meta: {
        description: 'Execution ID of the round whose feedback was retracted',
        optional: false,
      },
    },
    conversation_id: {
      type: 'keyword',
      _meta: { description: 'Conversation ID', optional: true },
    },
    trace_id: {
      type: 'keyword',
      _meta: {
        description: 'OTel trace ID — correlates with traces-* and round_complete events',
        optional: true,
      },
    },
    connector_id: {
      type: 'keyword',
      _meta: { description: 'LLM connector used for this round', optional: true },
    },
    model: {
      type: 'keyword',
      _meta: { description: 'Model identifier', optional: true },
    },
    agent_id: {
      type: 'keyword',
      _meta: { description: 'Agent ID', optional: true },
    },
    tool_names: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'Tool ID called during the round' },
      },
      _meta: { description: 'IDs of tools called during the round', optional: true },
    },
    input_tokens: {
      type: 'long',
      _meta: { description: 'Total input tokens used', optional: true },
    },
    output_tokens: {
      type: 'long',
      _meta: { description: 'Total output tokens generated', optional: true },
    },
    llm_calls: {
      type: 'long',
      _meta: { description: 'Number of LLM API calls made during the round', optional: true },
    },
  },
};

const COMPACTION_TRIGGERED_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.CompactionTriggered,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    execution_id: {
      type: 'keyword',
      _meta: { description: 'Agent execution ID', optional: true },
    },
    trigger: {
      type: 'keyword',
      _meta: {
        description:
          'Reason compaction was triggered: "forced" (context window exceeded), "round_start" (previous round was too long), or "proactive" (approaching the limit)',
        optional: false,
      },
    },
    token_count_before: {
      type: 'long',
      _meta: { description: 'Context token count before compaction', optional: false },
    },
    token_count_after: {
      type: 'long',
      _meta: { description: 'Context token count after compaction', optional: false },
    },
    summarized_cycle_count: {
      type: 'long',
      _meta: {
        description: 'Number of conversation cycles compressed by this compaction',
        optional: false,
      },
    },
    model_id: {
      type: 'keyword',
      _meta: {
        description: 'ID of the inference connector/endpoint used for the agent',
        optional: false,
      },
    },
  },
};

const CONVERSATION_SNAPSHOT_EVENT: AgentBuilderTelemetryEvent = {
  eventType: AGENT_BUILDER_EVENT_TYPES.ConversationSnapshot,
  schema: {
    agent_id: {
      type: 'keyword',
      _meta: {
        description:
          'ID of the agent (normalized: built-in agents keep ID, custom agents become "custom-<sha256_prefix>")',
        optional: false,
      },
    },
    conversation_id: {
      type: 'keyword',
      _meta: {
        description: 'Conversation ID',
        optional: false,
      },
    },
    conversation_kind: {
      type: 'keyword',
      _meta: {
        description: CONVERSATION_KIND_DESCRIPTION,
        optional: false,
      },
    },
    parent_conversation_id: {
      type: 'keyword',
      _meta: {
        description: PARENT_CONVERSATION_ID_DESCRIPTION,
        optional: true,
      },
    },
    execution_id: {
      type: 'keyword',
      _meta: {
        description: 'Agent execution ID',
        optional: false,
      },
    },
    outcome: {
      type: 'keyword',
      _meta: {
        description:
          'How the execution ended: responded (the round is finished), prompt_requested (paused for human input), failed or aborted',
        optional: false,
      },
    },
    round_count: {
      type: 'integer',
      _meta: {
        description: 'Number of rounds in the conversation',
        optional: false,
      },
    },
    event_count: {
      type: 'integer',
      _meta: {
        description: 'Number of timeline events in the conversation',
        optional: false,
      },
    },
    attachment_version_count: {
      type: 'integer',
      _meta: {
        description: 'Number of stored attachment versions, across all attachments',
        optional: false,
      },
    },
    tool_call_count: {
      type: 'integer',
      _meta: {
        description: 'Number of tool calls in the rounds of the conversation',
        optional: false,
      },
    },
    truncated_tool_result_count: {
      type: 'integer',
      _meta: {
        description: 'Number of tool calls whose stored results were cut by the storage limit',
        optional: false,
      },
    },
    tool_results_bytes: {
      type: 'long',
      _meta: {
        description: 'Serialized size in bytes of the tool results in the rounds',
        optional: false,
      },
    },
    max_tool_result_bytes: {
      type: 'long',
      _meta: {
        description: 'Serialized size in bytes of the results of the largest tool call',
        optional: false,
      },
    },
    rounds_bytes: {
      type: 'long',
      _meta: {
        description: 'Serialized size in bytes of the conversation rounds',
        optional: false,
      },
    },
    events_bytes: {
      type: 'long',
      _meta: {
        description: 'Serialized size in bytes of the timeline events',
        optional: false,
      },
    },
    attachments_bytes: {
      type: 'long',
      _meta: {
        description: 'Serialized size in bytes of the attachments, all versions included',
        optional: false,
      },
    },
    state_bytes: {
      type: 'long',
      _meta: {
        description: 'Serialized size in bytes of the conversation state',
        optional: false,
      },
    },
    total_bytes: {
      type: 'long',
      _meta: {
        description: 'Sum of the sizes of the rounds, events, attachments and state',
        optional: false,
      },
    },
  },
};

export const agentBuilderPublicEbtEvents: Array<EventTypeOpts<Record<string, unknown>>> = [
  OPT_IN_EVENT,
  OPT_OUT_EVENT,
  UI_CLICK_EVENT,
  ADD_TO_CHAT_CLICKED_EVENT,
  FILE_ADDED_EVENT,
  FILE_UPLOAD_FINISHED_EVENT,
  FILE_REJECTED_EVENT,
  MANAGE_ENTITY_LIST_VIEW_EVENT,
  USED_BY_WARNING_SHOWN_EVENT,
  USED_BY_WARNING_PROCEEDED_EVENT,
  INAPP_CHAT_OPEN_EVENT,
  FULLSCREEN_ENTRY_POINT_EVENT,
  HITL_PROMPT_SHOWN_EVENT,
  HITL_QUESTION_ANSWERED_EVENT,
  FEEDBACK_SUBMITTED_EVENT,
  FEEDBACK_RETRACTED_EVENT,
];

export const agentBuilderServerEbtEvents: Array<EventTypeOpts<Record<string, unknown>>> = [
  EXECUTION_COMPLETE_EVENT,
  AGENT_CREATED_EVENT,
  AGENT_UPDATED_EVENT,
  TOOL_CREATED_EVENT,
  SKILL_CREATED_EVENT,
  SKILL_UPDATED_EVENT,
  SKILL_DELETED_EVENT,
  SKILL_INVOKED_EVENT,
  PLUGIN_IMPORTED_EVENT,
  ROUND_COMPLETE_EVENT,
  ROUND_ERROR_EVENT,
  TOOL_CALL_SUCCESS_EVENT,
  TOOL_CALL_ERROR_EVENT,
  COMPACTION_TRIGGERED_EVENT,
  CONVERSATION_SNAPSHOT_EVENT,
  CONVERSATION_FIELDS_CHANGED_EVENT,
  DOCUMENT_READ_EVENT,
  THREAD_CREATED_EVENT,
];
