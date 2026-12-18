/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType, RefAttributes } from 'react';
import type { Observable } from 'rxjs';
import type { EuiFlyoutMenuAction } from '@elastic/eui';
import type { ScopedHistory } from '@kbn/core-application-browser';
import type { ChromeBreadcrumb } from '@kbn/core-chrome-browser';
import type { ConversationStarter } from '@kbn/agent-builder-common';
import type {
  AttachmentInput,
  ConversationAttachment,
  UpdateOriginResponse,
} from '@kbn/agent-builder-common/attachments';
import type { BrowserApiToolDefinition } from './tools/browser_api_tool';
import type {
  AgentsServiceStartContract,
  AttachmentServiceStartContract,
  ConversationsServiceStartContract,
  ConversationEventsServiceStartContract,
  RendererServiceStartContract,
  EventsServiceStartContract,
  ToolServiceStartContract,
} from '.';
import type { ConversationTemplateServiceStartContract } from './templates';

/**
 * Props for the embeddable conversation component.
 * Configures conversation behavior when embedded in the sidebar or other host.
 */
export interface EmbeddableConversationProps {
  /**
   * Called when the user submits a prompt, immediately before the conversation starts streaming.
   */
  onSubmit?: () => void;

  /**
   * Force starting a new conversation, ignoring any stored conversation IDs.
   * When true, a fresh conversation is always created.
   * @default false
   */
  newConversation?: boolean;

  /**
   * Session tag for conversation context. Used to maintain separate conversation
   * histories for different parts of the application.
   *
   * Examples:
   * - 'dashboard' - Conversations started from dashboard page
   * - 'search' - Conversations started from search interface
   * - 'observability' - Conversations in observability context
   *
   * Combined with agentId to restore the correct conversation when the sidebar reopens.
   * @default 'default'
   */
  sessionTag?: string;

  /**
   * Specific agent ID to use for this conversation.
   * If not provided, uses the last selected agent from localStorage.
   *
   * Examples:
   * - 'platform.core.dashboard' - Dashboard agent
   * - 'platform.core.general' - General agent
   */
  agentId?: string;

  /**
   * Optional initial message content to use when starting a new conversation.
   * Only applies when creating a new conversation (not when restoring existing ones).
   * Use with `autoSendInitialMessage` to control whether this message is automatically sent.
   *
   * Example: 'Show me error logs from the last hour'
   */
  initialMessage?: string;
  /**
   * Whether to automatically send the initial message when starting a new conversation.
   * Only applies when creating a new conversation (not when restoring existing ones).
   * Requires `initialMessage` to be provided.
   *
   * @default false
   */
  autoSendInitialMessage?: boolean;
  /**
   * Optional attachments with lazy content loading.
   * Content will be fetched when starting a new conversation round.
   * It will be appended only if it has changed since previous conversation round.
   */
  attachments?: ConversationAttachment[];

  /**
   * Optional heading shown on the empty "new conversation" screen in place of the
   * default "How can I help you?" greeting. Use this to surface a page-specific
   * call to action (e.g. "What do you want to automate?" for the workflow editor).
   *
   * The value is rendered as plain text; embedders are expected to pass an
   * already-translated string.
   */
  greetingMessage?: string;

  /**
   * Optional conversation starters shown as cards under the input on the empty "new conversation"
   * screen. They show only while the default Elastic AI agent is selected, so pass its `agentId` to
   * `openChat` if the sidebar should open with them. They replace the starters of the solution and
   * the default list; when omitted or empty, those are shown.
   *
   * At most 3 are shown, with labels of up to 30 characters. The label is rendered as plain text on
   * the card. A click sends the optional `prompt` of the starter as the message, or its label when
   * it has none. Pass already-translated strings.
   *
   * Like the rest of this config, they are kept until `clearChatConfig` is called, and `openChat`
   * options replace them.
   *
   * Example: `[{ label: 'Top errors', prompt: 'What are the top errors in the last hour?' }]`
   */
  conversationStarters?: readonly ConversationStarter[];

  /**
   * Browser API tools that the agent can use to interact with the page.
   * Tools are executed browser-side when the LLM requests them.
   *
   * Example:
   * ```typescript
   * browserApiTools: [{
   *   id: 'dashboard.config.update_title',
   *   description: 'Update the dashboard title',
   *   schema: z.object({
   *     title: z.string().describe('The new title')
   *   }),
   *   handler: async ({ title }) => {
   *     dashboardApi.updateTitle(title);
   *   }
   * }]
   * ```
   */
  browserApiTools?: Array<BrowserApiToolDefinition<any>>;
}

/**
 * Props accepted by the publicly exposed `EmbeddableConversation` component.
 *
 * Inline embedders typically only need to pass `EmbeddableConversationProps`.
 * `onClose` and `ariaLabelledBy` are optional — sensible defaults are provided
 * by the plugin when omitted.
 */
export interface PublicEmbeddableConversationProps extends EmbeddableConversationProps {
  onClose?: () => void;
  ariaLabelledBy?: string;
}

export interface EmbeddableConversationInputRef {
  /**
   * Add an attachment pill to the input. The pill appears immediately and the
   * user can remove it before sending. Duplicates (matched by `id`) are merged.
   */
  addAttachment: (attachment: ConversationAttachment) => void;
}

export interface PublicEmbeddableConversationInputProps {
  /**
   * Agent the input is bound to. Defaults to `agentBuilderDefaultAgentId` when omitted.
   */
  agentId?: string;
  /**
   * Optional override for the submit action. When provided, submitting the
   * input calls this handler with the message and its attachments (e.g. pasted
   * images) instead of navigating to the Agent Builder app. Use this when
   * embedding the input in a host UI that handles the message locally (e.g.
   * via `openChat`). A pasted PDF comes as `{ type: 'binary', origin: <file id> }`
   * with no `data`: pass it on as it is, the server reads the file when the message is sent.
   */
  onSubmit?: (message: string, attachments: ConversationAttachment[]) => void;
}

/**
 * Options passed when opening or toggling the conversation sidebar.
 */
export interface OpenConversationSidebarOptions extends EmbeddableConversationProps {
  onClose?: () => void;
  /**
   * Conversation id to restore when the sidebar opens.
   */
  conversationId?: string;
}

/**
 * Options passed when opening conversation details.
 */
export interface OpenConversationDetailsOptions {
  conversationId: string;
  onClose?: () => void;
  /** Called each time a change made from the flyout, such as a severity or status update, succeeds. */
  onConversationUpdated?: () => void;
  /** Icon buttons rendered in the flyout menu bar, before the close button (e.g. copy link). */
  trailingActions?: EuiFlyoutMenuAction[];
}

/**
 * Handle to control a conversation sidebar programmatically.
 */
export interface ConversationSidebarRef {
  close(): void;
}

/**
 * Return value from opening the conversation sidebar.
 */
export interface OpenConversationSidebarReturn {
  chatRef: ConversationSidebarRef;
}

/**
 * What Arc passes to the mount function of an app it hosts.
 */
export interface HostedAppMountParameters {
  /** Element inside Arc's layout to render into. */
  element: HTMLElement;
  /** History scoped to the hosted app's path under Arc. */
  history: ScopedHistory;
  /** Id of the Kibana app the pages render in. The hosted app builds its links from it. */
  appId: string;
  /** Path of the hosted app inside that Kibana app, for example `/context`. */
  basePath: string;
  /** Sets the breadcrumbs below Arc's root crumb. The hosted app passes its own trail. */
  setBreadcrumbs: (breadcrumbs: ChromeBreadcrumb[]) => void;
}

export type HostedAppUnmount = () => void;

/**
 * An app whose pages render inside Arc's layout, under `/app/arc/{id}`.
 */
export interface HostedAppRegistration {
  /** Path segment under Arc. It cannot be a segment Arc routes itself. */
  id: string;
  title: string;
  /** EUI icon shown beside the title in Arc's sidebar. */
  icon?: string;
  /** Extra terms that find the app in global search. */
  keywords?: string[];
  /**
   * Whether the current user can open the app right now. Arc's route, sidebar item and search
   * entry follow it, so the hosted app keeps ownership of its own access rule.
   */
  isAvailable$: Observable<boolean>;
  mount: (params: HostedAppMountParameters) => HostedAppUnmount | Promise<HostedAppUnmount>;
}

export interface HostedAppsServiceStartContract {
  register: (registration: HostedAppRegistration) => void;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface AgentBuilderPluginSetup {}

/**
 * Embeddable chat access signals matching the embeddable access boundary checks
 * in the agent_builder plugin (license, LLM connector).
 */
export interface EmbeddableChatAccess {
  hasRequiredLicense: boolean;
  hasLlmConnector: boolean;
}

/**
 * Public start contract for the browser-side agentBuilder plugin.
 */
export interface AgentBuilderPluginStart {
  /**
   * Agent service contract, can be used to list agents.
   */
  agents: AgentsServiceStartContract;
  /**
   * Attachment service contract, can be used to register and retrieve attachment UI definitions.
   */
  attachments: AttachmentServiceStartContract;
  /**
   * Renderer service contract, can be used to register and retrieve renderer UI definitions.
   */
  renderers: RendererServiceStartContract;
  /**
   * Conversation template service contract, can be used to register and retrieve
   * per-template UI definitions (reusable tabs, and which tabs each template shows).
   */
  conversationTemplates: ConversationTemplateServiceStartContract;
  /**
   * Tool service contract, can be used to list or execute tools.
   */
  tools: ToolServiceStartContract;
  /**
   * Events service contract, can be used to listen to chat events.
   */
  events: EventsServiceStartContract;
  /** Browser-side UI registry for custom conversation events. */
  conversationEvents: ConversationEventsServiceStartContract;
  /**
   * Conversations service contract, can be used to append events to conversations.
   */
  conversations: ConversationsServiceStartContract;
  /**
   * Hosted apps contract, can be used to register an app whose pages render inside Arc.
   */
  hostedApps: HostedAppsServiceStartContract;
  /**
   * Resolves Agent Builder access (enterprise license, LLM connector). Callers must
   * also require `application.capabilities.agentBuilder.show === true` before
   * programmatically opening chat.
   */
  getAgentBuilderAccess: () => Promise<EmbeddableChatAccess>;
  /**
   * Opens the conversation sidebar.
   *
   * @param options - Configuration options for the sidebar
   * @returns An object containing the sidebar reference
   *
   * @example
   * ```tsx
   * // Open a new conversation with close handler
   * const { chatRef } = plugins.agentBuilder.openChat({
   *   onClose: () => console.log('Chat closed')
   * });
   *
   * // Programmatically close the chat
   * chatRef.close();
   * ```
   */
  openChat: (options?: OpenConversationSidebarOptions) => OpenConversationSidebarReturn;
  /**
   * Toggles the conversation sidebar.
   *
   * If the sidebar is open, it will be closed. Otherwise, it will be opened.
   */
  toggleChat: (options?: OpenConversationSidebarOptions) => void;
  setChatConfig: (config: EmbeddableConversationProps) => void;
  clearChatConfig: () => void;
  /**
   * Adds an attachment to the active conversation sidebar.
   * If no sidebar is open, the attachment is ignored.
   *
   * @param attachment - The attachment to add
   */
  addAttachment: (attachment: AttachmentInput) => void;
  /**
   * Removes a staged attachment from the active conversation sidebar by its id.
   * If no sidebar is open or the id is not found, the call is a no-op.
   *
   * @param attachmentId - The id of the attachment to remove
   */
  removeAttachment: (attachmentId: string) => void;
  /**
   * Updates the origin of an attachment in a conversation.
   * Use this after saving a by-value attachment to link it to its persistent store.
   *
   * @param conversationId - The conversation containing the attachment
   * @param attachmentId - The ID of the attachment to update
   * @param origin - Origin string for the attachment (e.g. saved object id); same value passed to `resolve` on the server
   * @returns Promise resolving to the update result
   *
   * @example
   * ```tsx
   * // Link attachment to a saved object
   * await plugins.agentBuilder.updateAttachmentOrigin(
   *   conversationId,
   *   attachmentId,
   *   savedObjectId
   * );
   * ```
   */
  updateAttachmentOrigin: (
    conversationId: string,
    attachmentId: string,
    origin: string
  ) => Promise<UpdateOriginResponse>;
  /**
   * Inline-embeddable conversation component, pre-bound to the plugin's
   * internal services. Render this anywhere in the app to host a fully
   * functional agent_builder chat without the sidebar chrome.
   */
  EmbeddableConversation: ComponentType<PublicEmbeddableConversationProps>;
  /**
   * Inline-embeddable chat **input** component, pre-bound to the plugin's
   * internal services.
   *
   * Use this when you want to give users an Agent Builder–style entry point
   * inside your own UI without hosting the full conversation.
   *
   * @example
   * ```tsx
   * const inputRef = useRef<EmbeddableConversationInputRef>(null);
   *
   * <plugins.agentBuilder.EmbeddableConversationInput
   *   ref={inputRef}
   *   agentId="my-agent-id"
   * />
   * <button onClick={() => inputRef.current?.addAttachment(att)}>Attach</button>
   * ```
   */
  EmbeddableConversationInput: ComponentType<
    PublicEmbeddableConversationInputProps & RefAttributes<EmbeddableConversationInputRef>
  >;
  /**
   * Opens the conversation details flyout. Flyouts opened from its content stack on top of it with
   * a Back button when opened with `session: 'start'` and `CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY`.
   */
  openConversationDetails: (options: OpenConversationDetailsOptions) => Promise<() => void>;
}
