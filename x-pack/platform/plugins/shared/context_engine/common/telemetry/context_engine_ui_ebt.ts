/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Stable `data-ebt-*` wire values for Context Engine UI click tracking.
 * Used with `getEbtProps()` from `@kbn/ebt-click`.
 *
 * Page-level elements identify navigation and chrome. Section-level elements
 * (suffix `.panel`, `.card`, etc.) identify interactions within a page area.
 */
const ebtElement = {
  aiIndexListPage: 'contextEngine.aiIndexListPage',
  aiIndexListPageCard: 'contextEngine.aiIndexListPage.card',
  aiIndexListPageManagedRow: 'contextEngine.aiIndexListPage.managedRow',
  aiIndexListPageToolbar: 'contextEngine.aiIndexListPage.toolbar',
  aiIndexListPageDeleteModal: 'contextEngine.aiIndexListPage.deleteModal',
  aiIndexCreatePage: 'contextEngine.aiIndexCreatePage',
  aiIndexCreateModal: 'contextEngine.aiIndexCreateModal',
  aiIndexCreatePageTraceSelector: 'contextEngine.aiIndexCreatePage.traceSelector',
  aiIndexDetailPage: 'contextEngine.aiIndexDetailPage',
  aiIndexDetailPageOnboardingPanel: 'contextEngine.aiIndexDetailPage.onboardingPanel',
  aiIndexDetailPageOverview: 'contextEngine.aiIndexDetailPage.overview',
  aiIndexDetailPageSetupWizard: 'contextEngine.aiIndexDetailPage.setupWizard',
  aiIndexDetailPageDescriptionPanel: 'contextEngine.aiIndexDetailPage.descriptionPanel',
  aiIndexDetailPageTracesPanel: 'contextEngine.aiIndexDetailPage.tracesPanel',
  aiIndexDetailPageSourcesPanel: 'contextEngine.aiIndexDetailPage.sourcesPanel',
  aiIndexDetailPageAutomationsPanel: 'contextEngine.aiIndexDetailPage.automationsPanel',
  aiIndexDetailPageDreamingPanel: 'contextEngine.aiIndexDetailPage.dreamingPanel',
  aiIndexDetailPageSignalsPanel: 'contextEngine.aiIndexDetailPage.signalsPanel',
  aiIndexDetailPageListKiPanel: 'contextEngine.aiIndexDetailPage.listKiPanel',
  viewKiPage: 'contextEngine.viewKiPage',
  aiIndexDetailFlyout: 'contextEngine.aiIndexDetailFlyout',
  aiIndexDetailFlyoutSignalGroup: 'contextEngine.aiIndexDetailFlyout.signalGroup',
  aiIndexDetailFlyoutSignalDetail: 'contextEngine.aiIndexDetailFlyout.signalDetail',
} as const;

const ebtAction = {
  navigation: {
    BACK: 'back',
    LEARN_MORE_DOCS: 'learn_more_docs',
  },
  aiIndexList: {
    CREATE: 'create',
    OPEN_CARD: 'open_card',
    OPEN_MANAGED_ROW: 'open_managed_row',
    CARD_ACTIONS_MENU: 'open_actions_menu',
    DELETE: 'delete',
    CLEAR_FILTERS: 'clear_filters',
    DELETE_KI_CHECKBOX: 'delete_ki_checkbox',
    DELETE_AUTOMATIONS_CHECKBOX: 'delete_automations_checkbox',
  },
  aiIndexCreate: {
    CREATE: 'create',
    SELECT_STORAGE_INDEX: 'select_index',
    SELECT_STORAGE_DATA_STREAM: 'select_data_stream',
  },
  aiIndexDetail: {
    TAB_OVERVIEW: 'tab_overview',
    TAB_SOURCES: 'tab_sources',
    TAB_KNOWLEDGE_INDICATORS: 'tab_knowledge_indicators',
  },
  onboarding: {
    COPY_PROMPT: 'copy_prompt',
    SELECT_AGENT_TAB: 'select_agent_tab',
    SAVE_CHAT_AGENTS: 'save_chat_agents',
  },
  setupWizard: {
    CONTINUE: 'setup_wizard_continue',
    SAVE_AND_CONTINUE: 'setup_wizard_save_and_continue',
    SKIP: 'setup_wizard_skip',
    BACK: 'setup_wizard_back',
    FINISH: 'setup_wizard_finish',
    SAVE_AND_FINISH: 'setup_wizard_save_and_finish',
    SKIP_AND_FINISH: 'setup_wizard_skip_and_finish',
    EXIT: 'setup_wizard_exit',
    GO_TO_STEP: 'setup_wizard_go_to_step',
    OPEN_SETTINGS: 'setup_wizard_open_settings',
  },
  overview: {
    OPEN_STAT_CARD: 'open_stat_card',
    OPEN_RECENT_DOCUMENT: 'open_recent_document',
    VIEW_ALL_DOCUMENTS: 'view_all_documents',
    OPEN_FAILED_RUN: 'open_failed_run',
    VIEW_FAILED_AUTOMATIONS: 'view_failed_automations',
  },
  description: {
    SAVE: 'save_description',
    CANCEL: 'cancel_description',
  },
  traces: {
    EDIT: 'edit_traces',
    SAVE: 'save_traces',
    CANCEL: 'cancel_traces',
    TOGGLE_ELASTIC_AGENT: 'toggle_elastic_agent',
    TOGGLE_DATA_STREAM: 'toggle_data_stream',
    SELECT_AGENT: 'select_agent',
    SELECT_DATA_STREAM: 'select_data_stream',
  },
  sources: {
    SAVE: 'save_sources',
    CANCEL: 'cancel_sources',
    CREATE_CONNECTOR: 'create_connector',
    TOGGLE_CONNECTOR: 'toggle_connector',
    REMOVE_SOURCE: 'remove_source',
  },
  dreaming: {
    RUN_NOW: 'run_dreaming',
  },
  automations: {
    SUGGEST: 'suggest_automation',
    CREATE: 'create_automation',
    ADD_MENU: 'open_add_automation_menu',
    MANAGE_IN_SETTINGS: 'manage_automations_in_settings',
    ROW_ACTIONS_MENU: 'open_automation_actions_menu',
    RUN_WORKFLOW: 'run_actions_workflows',
    PREVIEW_WORKFLOW: 'preview_actions_workflows',
    OPEN_WORKFLOW: 'open_workflow',
    REMOVE: 'remove_automation',
  },
  signals: {
    ANALYZE: 'analyze_signals',
    VIEW_GROUP: 'view_group',
    VIEW_SIGNAL: 'view_signal',
    GROUP_ANALYZE: 'group_analyze',
    LOAD_MORE: 'load_more_signals',
    PREVIOUS: 'previous_signal',
    NEXT: 'next_signal',
    INTERACT_FEEDBACK_AGENT: 'interact_feedback_agent',
  },
  listKi: {
    DISCOVER_LINK: 'open_ki_discover',
    VIEW_MODE_LIST: 'view_mode_list',
    VIEW_MODE_GRAPH: 'view_mode_graph',
    TOGGLE_TYPE: 'toggle_ki_type',
    FILTER_STATUS: 'filter_status',
    SORT: 'sort_ki',
    SEARCH: 'search_ki',
    LOAD_MORE: 'load_more_ki',
    DISCOVER_CAP_REACHED: 'open_ki_discover_cap_reached',
    OPEN_ROW: 'open_row',
  },
  viewKi: {
    TAB_DETAILS: 'tab_details',
    TAB_DOCUMENT: 'tab_document',
    DELETE: 'delete',
    RESTORE: 'restore',
    OPEN_CONNECTION: 'open_connection',
  },
  editKi: {
    EDIT: 'edit',
    SAVE: 'save_content',
    CANCEL: 'cancel_content',
  },
} as const;

export const CONTEXT_ENGINE_UI_EBT = {
  element: ebtElement,
  action: ebtAction,
} as const;

export type ContextEngineUiEbt = typeof CONTEXT_ENGINE_UI_EBT;
