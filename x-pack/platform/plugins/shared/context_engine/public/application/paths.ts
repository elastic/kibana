/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiViewMode } from './components/ki/ki_view_mode_toggle';

export const CONTEXT_ENGINE_PATHS = {
  landing: '/',
  detail: '/ai_index/:id',
  detailSources: '/ai_index/:id/sources',
  detailKnowledgeDocuments: '/ai_index/:id/knowledge_documents',
  detailSettings: '/ai_index/:id/settings',
  /** The page that used to set up dreaming; it redirects to the AI index Overview. */
  dreamingTemplate: '/ai_index/:id/dreaming_template',
} as const;

/**
 * Query param that holds the id of the Knowledge document selected on the tab. Document ids are
 * free text, so they go in the query (the same pattern as Discover's single document page).
 */
export const KI_DOC_QUERY_PARAM = 'doc';

/** Query param that switches the Knowledge documents tab to the graph (`?mode=graph`). */
export const KI_VIEW_MODE_QUERY_PARAM = 'mode';
export const KI_GRAPH_VIEW_MODE = 'graph';

export const getAiIndexDetailPath = (id: string): string => `/ai_index/${id}`;

export const getAiIndexSourcesPath = (id: string): string => `/ai_index/${id}/sources`;

export const getAiIndexKnowledgeDocumentsPath = (id: string): string =>
  `/ai_index/${id}/knowledge_documents`;

export const getAiIndexSettingsPath = (id: string): string => `/ai_index/${id}/settings`;

/** URL hash that makes the Settings tab scroll to its Automations panel. */
export const AUTOMATIONS_HASH = '#automations';

export const getAiIndexAutomationsPath = (id: string): string =>
  `${getAiIndexSettingsPath(id)}${AUTOMATIONS_HASH}`;

/** The list is the default view, so it has no param. */
export const getKiViewModeParams = (viewMode: KiViewMode): Record<string, string> =>
  viewMode === 'graph' ? { [KI_VIEW_MODE_QUERY_PARAM]: KI_GRAPH_VIEW_MODE } : {};

/** The Knowledge documents tab with the document `kiId` selected. */
export const getKnowledgeDocumentLocation = (
  aiIndexId: string,
  kiId: string,
  viewMode: KiViewMode = 'list'
): { path: string; params: Record<string, string> } => ({
  path: getAiIndexKnowledgeDocumentsPath(aiIndexId),
  params: { [KI_DOC_QUERY_PARAM]: kiId, ...getKiViewModeParams(viewMode) },
});
