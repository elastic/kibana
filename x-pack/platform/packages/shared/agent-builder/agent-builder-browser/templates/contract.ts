/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType, ReactNode } from 'react';
import type { EuiFlyoutMenuAction, IconType } from '@elastic/eui';
import type {
  FlyoutFooterPrimaryActionMenuProps,
  FlyoutFooterPrimaryActionProps,
  FlyoutFooterSecondaryActionProps,
  FlyoutHeaderBadgeProps,
  FlyoutHeaderInfoBlockProps,
  FlyoutHeaderMetaBlockProps,
} from '@kbn/flyout-template';
import type {
  Conversation,
  ConversationWithoutRoundsWithPermissions,
} from '@kbn/agent-builder-common';
import type { AttachmentServiceStartContract } from '../attachments';

/**
 * Props for conversation details tabs and for `useDetailsFlyout`.
 */
export interface ConversationTemplateDetailsFlyoutRenderProps {
  /** The conversation the flyout is showing. */
  conversation: Conversation;
  /** Whether the flyout was opened by the chat's details button rather than the public API. */
  isOpenedFromChat: boolean;
  /**
   * Forces a refetch of the conversation this flyout is showing. Stable across renders, so it is
   * safe in a dependency array. Only provided when the flyout was opened through the public API
   * (`isOpenedFromChat === false`); the in-chat flyout's conversation is already kept live by the
   * chat's own cache, so it is `undefined` there.
   */
  refetchConversation?: () => Promise<void>;
}

/**
 * A reusable conversation flyout tab, registered once and referenced by id from any
 * number of template UI definitions.
 */
export interface ConversationTemplateTabDefinition {
  /** Localized display label for the tab. */
  label: string;
  /**
   * Tab body. Rendered as a component so it may use hooks.
   *
   * Must be self-contained: capture your plugin's services in a closure at registration and
   * mount any providers you need inside this component. The flyout can render outside any
   * `KibanaContextProvider`, so ambient context (`useKibana()` etc.) is not available.
   */
  content: ComponentType<ConversationTemplateDetailsFlyoutRenderProps>;
}

/**
 * The conversation details flyout's header and footer, as data. Agent Builder renders it with
 * `@kbn/flyout-template`, so the parts take that package's props.
 */
export interface ConversationTemplateDetailsFlyoutDescriptor {
  header: {
    /**
     * Plain text, so the collapsed header can show it in full on hover. The flyout menu is titled
     * "Summary" either way.
     */
    title: string;
    description?: ReactNode;
    /** Shows a spinner after the title, for work the header reflects (e.g. a sync). */
    isLoading?: boolean;
    /** Accessible name of the `isLoading` spinner, saying what is loading. */
    loadingLabel?: string;
    metaBlocks?: FlyoutHeaderMetaBlockProps[];
    badges?: FlyoutHeaderBadgeProps[];
    infoBlocks?: FlyoutHeaderInfoBlockProps[];
  };
  footer?: {
    primary?: FlyoutFooterPrimaryActionProps;
    /** A menu of actions in the primary slot, such as "Actions". Shown instead of `primary`. */
    primaryMenu?: FlyoutFooterPrimaryActionMenuProps;
    secondary?: FlyoutFooterSecondaryActionProps;
  };
}

/** Props for `useDetailsFlyout`. */
export interface ConversationTemplateDetailsFlyoutHookProps extends ConversationTemplateDetailsFlyoutRenderProps {
  /**
   * Deletes the conversation, then closes the flyout. The flyout stops polling the conversation
   * while the delete runs, so it does not report it missing. Rejects, leaving the flyout open,
   * when the delete fails. Only provided when the flyout was opened through the public API.
   */
  deleteConversation?: () => Promise<void>;
}

/** What a template's `detailsFlyout.load` resolves to. */
export interface ConversationTemplateDetailsFlyoutModule {
  /**
   * Returns the flyout's header and footer for a conversation. Called as a hook, on every render
   * of the flyout, inside `Provider`.
   */
  useDetailsFlyout: (
    props: ConversationTemplateDetailsFlyoutHookProps
  ) => ConversationTemplateDetailsFlyoutDescriptor;
  /**
   * Wraps the flyout so `useDetailsFlyout` and the values it returns can use the template's own
   * contexts, such as its Kibana services or query client. The flyout renders outside them.
   */
  Provider?: ComponentType<{ children: ReactNode }>;
}

export interface ConversationTemplateBriefCardRenderProps {
  conversation: ConversationWithoutRoundsWithPermissions;
}

export interface ConversationLocation {
  conversationId: string;
  agentId: string;
  openDetails?: boolean;
  /** Opens the Agent Builder page with its conversation list sidebar collapsed. */
  collapseSidebar?: boolean;
}

/** Shared capabilities supplied by Agent Builder to all template UI registration callbacks. */
export interface ConversationTemplateUIContext {
  /** Public service for looking up attachment UI definitions. */
  attachmentsService: AttachmentServiceStartContract;
  /** Opens the sidebar using the existing conversation navigation behavior. */
  openSidebarConversation: (conversationId: string) => void;
  /** Closes the sidebar and opens an existing conversation in the Agent Builder app. */
  openFullscreenConversation: (options: ConversationLocation) => Promise<void>;
  /** Absolute URL of the page `openFullscreenConversation` opens, for sharing. */
  getConversationUrl: (options: ConversationLocation) => string;
}

/**
 * UI contributions for a conversation template. Tabs are referenced by id and resolved
 * at render time, so registration order across plugins does not matter.
 */
export interface ConversationTemplateUIDefinition {
  /** Localized display name for the template, shown in the conversation UI (e.g. title badge). */
  name: string;
  /** Optional icon shown alongside the name. */
  icon?: IconType;
  /** Tab ids rendered in this order. Ids with no registered tab are skipped. */
  tabs: readonly string[];
  /** Self-contained card component; capture solution services and providers at registration. */
  briefCard?: ComponentType<ConversationTemplateBriefCardRenderProps>;
  /** Optional flyout content; capture capabilities from the template registration context. */
  detailsFlyout?: {
    /**
     * Loads the module that describes the flyout's header and footer. Called the first time a
     * flyout for this template opens, and again on the next open after a load that failed; the
     * flyout shows its loading state until it resolves. Use a dynamic `import()` so the module
     * stays out of the page-load bundle. Without it, the flyout is titled "Summary" and has no
     * footer.
     */
    load?: () => Promise<ConversationTemplateDetailsFlyoutModule>;
    /**
     * Icon buttons rendered in the in-chat flyout's menu bar, before the close button. Flyouts opened
     * with `openConversationDetails` take their actions from its `trailingActions` option instead.
     */
    trailingActions?: (
      props: Pick<ConversationTemplateDetailsFlyoutRenderProps, 'conversation'>
    ) => EuiFlyoutMenuAction[];
  };
}

/**
 * Public API for registering conversation template UI.
 *
 * Tab ids are a global keyspace — prefix them with your plugin or solution name
 * (e.g. `security.entities`). Duplicate registration of a tab id or template id throws.
 */
export interface ConversationTemplateServiceStartContract {
  /**
   * Register a reusable flyout tab with a callback invoked once with Agent Builder capabilities.
   */
  registerTab(
    tabId: string,
    createDefinition: (context: ConversationTemplateUIContext) => ConversationTemplateTabDefinition
  ): void;
  /**
   * Resolve a registered tab, if any.
   */
  getTab(tabId: string): ConversationTemplateTabDefinition | undefined;
  /**
   * Register template UI with a callback invoked once with Agent Builder capabilities.
   */
  registerTemplateUIDefinition(
    templateId: string,
    createDefinition: (context: ConversationTemplateUIContext) => ConversationTemplateUIDefinition
  ): void;
  /**
   * Resolve the UI definition for a template, if one has been registered.
   */
  getTemplateUIDefinition(templateId: string): ConversationTemplateUIDefinition | undefined;
}
