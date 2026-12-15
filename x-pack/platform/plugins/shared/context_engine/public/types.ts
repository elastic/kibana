/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppMountParameters, ChromeBreadcrumb, CoreStart } from '@kbn/core/public';
import type { CloudStart } from '@kbn/cloud-plugin/public';
import type { ConsolePluginStart } from '@kbn/console-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { TriggersAndActionsUIPublicPluginStart } from '@kbn/triggers-actions-ui-plugin/public';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import type { HostedAppRegistration } from '@kbn/agent-builder-browser';
import type { AiIndexHttpItem, GetAiIndexResponse } from '../common/http_api/ai_indices';
import type { ContextEngineAppChromeAdapter } from './app_chrome_adapter';

/**
 * Context passed to the "Analyze & improve" chat opener: the AI index the user is looking at and,
 * optionally, the tag/group they are scoped to. The opener fetches the signals server-side; the
 * materialized signals are intentionally NOT passed so the opener always works from the
 * authoritative, complete set.
 */
export interface AnalyzeAndImproveContext {
  aiIndex: AiIndexHttpItem;
  /** The tag/group the action is scoped to, when drilled into a single group. */
  tag?: string;
}

/** Opens Agent Builder to analyze the given signals. */
export type ChatOpener = (context: AnalyzeAndImproveContext) => void | Promise<void>;

/** Options passed to Agent Builder `openChat` for an Analyze & improve hand-off. */
export interface AnalyzeChatOptions {
  /** Feedback agent to open. */
  agentId?: string;
  /** When true, start a new conversation. */
  newConversation: boolean;
  /** Session tag for this AI index's conversation. */
  sessionTag: string;
  /** Attachments passed to Agent Builder. */
  attachments: AttachmentInput[];
}

export type { ContextEngineAppChromeAdapter } from './app_chrome_adapter';

export interface SuggestAutomationParams {
  aiIndex: GetAiIndexResponse;
  spaceId: string;
  onSaved: () => void;
}

/** Powers the Suggest automation button. Registered via {@link AgentBuilderIntegration}. */
export interface SuggestAutomationProvider {
  canSuggest: (params: { aiIndex: GetAiIndexResponse | undefined; isManaged: boolean }) => boolean;
  /** Resolves once the chat is open, so the caller can show the gather as pending until then. */
  suggestAutomation: (params: SuggestAutomationParams) => Promise<void>;
  /** Subscribe to successful save_automation tool results for an AI index. Returns unsubscribe. */
  subscribeToAutomationSaved: (aiIndexId: string, onSaved: () => void) => () => void;
}

/** Suggest-automation hooks registered by context_engine_agent_builder. */
export interface AgentBuilderIntegration {
  suggestAutomation: SuggestAutomationProvider;
}

export interface ContextEnginePluginSetup {
  registerAppChromeAdapter: (adapter: ContextEngineAppChromeAdapter) => void;
}

export interface ContextEnginePluginStart {
  /** Registers suggest-automation hooks used by the Context Engine UI. */
  registerAgentBuilderIntegration: (integration: AgentBuilderIntegration) => void;
  /** Context's pages, for registering with Arc, which hosts them. */
  hostedApp: HostedAppRegistration;
}

export interface ContextEngineSetupDependencies {
  workflowsExtensions: WorkflowsExtensionsPublicPluginSetup;
}

export interface ContextEngineStartDependencies {
  data: DataPublicPluginStart;
  share: SharePluginStart;
  triggersActionsUi: TriggersAndActionsUIPublicPluginStart;
  cloud?: CloudStart;
  console?: ConsolePluginStart;
  spaces?: SpacesPluginStart;
}

/** The Kibana app Context's pages render in, and their path inside it. */
export interface ContextEngineHost {
  appId: string;
  basePath: string;
  /** Sets the breadcrumbs below the host's root crumb. */
  setBreadcrumbs: (breadcrumbs: ChromeBreadcrumb[]) => void;
}

export interface ContextEngineServicesContextDeps {
  history: AppMountParameters['history'];
  host: ContextEngineHost;
  appChrome?: ContextEngineAppChromeAdapter;
}

export type ContextEngineAppServices = CoreStart & ContextEngineServicesContextDeps;
