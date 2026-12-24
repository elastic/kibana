/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type CoreSetup,
  type CoreStart,
  type Plugin,
  type PluginInitializerContext,
  type AppUpdater,
} from '@kbn/core/public';
import type { Logger } from '@kbn/logging';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import {
  CHAT_ATTACHMENT_BINARIES_FILE_KIND,
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
  MAX_BINARY_FILE_KIND_BYTES,
  MAX_IMAGE_BYTES,
  SUPPORTED_BINARY_MIME_TYPES,
  SUPPORTED_IMAGE_MIME_TYPES,
} from '@kbn/agent-builder-common/attachments';
import { BehaviorSubject, distinctUntilChanged, type Subscription } from 'rxjs';
import { AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/management-settings-ids';
import React from 'react';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/public';
import { ProjectRoutingAccess } from '@kbn/cps-utils';
import { registerLocators } from './locator/register_locators';
import { buildAgentBuilderDeepLinks, registerAnalytics, registerApp } from './register';
import { AgentBuilderNavControlInitiator } from './components/nav_control/lazy_agent_builder_nav_control';
import {
  AgentBuilderAccessChecker,
  AgentService,
  AttachmentsService,
  RenderersService,
  ConversationEventsService,
  ChatService,
  ConversationsService,
  ConversationTemplatesService,
  DocLinksService,
  NavigationService,
  ToolsService,
  SkillsService,
  SmlService,
  OAuthClientsService,
  PluginsService,
  EventsService,
  SpaceSettingsService,
  type AgentBuilderInternalService,
} from './services';
import { createPublicEmbeddableChatAccess } from './services/access';
import { PanelChat } from './services/panel_chat';
import { upsertAttachmentsIntoList } from './application/context/conversation/upsert_attachments_into_list';
import { removeAttachmentById } from './application/context/conversation/remove_attachment_by_id';
import { createPublicAttachmentContract } from './services/attachments';
import { createPublicConversationTemplatesContract } from './services/conversation_templates';
import { createPublicRenderersContract } from './services/renderers';
import { createPublicConversationEventsContract } from './services/conversation_events';
import { createPublicToolContract } from './services/tools';
import { createPublicAgentsContract } from './services/agents';
import { createPublicEventsContract } from './services/events';
import { createPublicConversationsContract } from './services/conversations';
import { registerWorkflowSteps } from './step_types';
import type {
  ConfigSchema,
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies,
  ConversationSidebarRef,
  OpenConversationDetailsOptions,
} from './types';
import type { EmbeddableConversationProps } from './embeddable/types';
import type {
  PublicEmbeddableConversationProps,
  PublicEmbeddableConversationInputProps,
  EmbeddableConversationInputRef,
} from './types';
import type { OpenConversationSidebarOptions, OpenSidebarInternalOptions } from './sidebar/types';
import {
  setSidebarServices,
  setSidebarRuntimeContext,
  clearSidebarRuntimeContext,
} from './sidebar';
import { appPaths } from './application/utils/app_paths';
import { searchParamNames } from './application/search_param_names';
import { storageKeys } from './application/storage_keys';
import { AGENTBUILDER_APP_ID } from '../common/features';

const getConversationPath = ({
  conversationId,
  agentId,
  openDetails,
  collapseSidebar,
}: {
  conversationId: string;
  agentId: string;
  openDetails?: boolean;
  collapseSidebar?: boolean;
}): string => {
  const basePath = appPaths.agent.conversations.byId({ agentId, conversationId });
  const searchParams = new URLSearchParams();
  if (openDetails) {
    searchParams.set(searchParamNames.openConversationDetails, 'true');
  }
  if (collapseSidebar) {
    searchParams.set(searchParamNames.sidebarCollapsed, 'true');
  }
  const search = searchParams.toString();
  return search ? `${basePath}?${search}` : basePath;
};

export class AgentBuilderPlugin implements Plugin<
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies
> {
  logger: Logger;
  private conversationActiveConfig: EmbeddableConversationProps = {};
  private internalServices?: AgentBuilderInternalService;
  private setupServices?: {
    navigationService: NavigationService;
    usageCollection?: UsageCollectionSetup;
  };
  private activeSidebarRef: ConversationSidebarRef | null = null;
  private sidebarCallbacks: {
    updateProps: (props: EmbeddableConversationProps) => void;
    resetChatConfig: () => void;
    addAttachment: (attachment: AttachmentInput) => void;
    removeAttachmentById: (attachmentId: string) => void;
  } | null = null;
  private appUpdater$ = new BehaviorSubject<AppUpdater>(() => ({}));
  private isEarsEnabled = true;
  private isEarsExperimentalEnabled = false;
  private readonly isServerless: boolean;
  private experimentalDeepLinksSubscription?: Subscription;
  private sidebarOpenSubscription?: Subscription;

  constructor(context: PluginInitializerContext<ConfigSchema>) {
    this.logger = context.logger.get();
    this.isServerless = context.env.packageInfo.buildFlavor === 'serverless';
  }
  setup(
    core: CoreSetup<AgentBuilderStartDependencies, AgentBuilderPluginStart>,
    deps: AgentBuilderSetupDependencies
  ): AgentBuilderPluginSetup {
    const navigationService = new NavigationService({
      management: deps.management.locator,
      licenseManagement: deps.licenseManagement?.locator,
    });

    this.setupServices = { navigationService, usageCollection: deps.usageCollection };
    this.isEarsEnabled = deps.actions.isEarsEnabled;
    this.isEarsExperimentalEnabled = deps.actions.isEarsExperimentalEnabled;

    deps.files.registerFileKind({
      id: CHAT_ATTACHMENT_IMAGES_FILE_KIND,
      allowedMimeTypes: [...SUPPORTED_IMAGE_MIME_TYPES],
      maxSizeBytes: MAX_IMAGE_BYTES,
    });

    deps.files.registerFileKind({
      id: CHAT_ATTACHMENT_BINARIES_FILE_KIND,
      allowedMimeTypes: [...SUPPORTED_BINARY_MIME_TYPES],
      maxSizeBytes: MAX_BINARY_FILE_KIND_BYTES,
    });

    registerApp({
      core,
      getServices: () => {
        if (!this.internalServices) {
          throw new Error('getServices called before plugin start');
        }
        return this.internalServices;
      },
      appUpdater$: this.appUpdater$,
    });

    registerAnalytics({ analytics: core.analytics });
    registerLocators(deps.share);

    registerWorkflowSteps(deps.workflowsExtensions, core);

    core.chrome.sidebar.registerApp({
      appId: 'agentBuilder',
      restoreOnReload: false,
      loadComponent: async () => {
        const { SidebarConversation } = await import('./sidebar/sidebar_conversation');
        return SidebarConversation;
      },
    });

    return {};
  }

  start(
    core: CoreStart,
    startDependencies: AgentBuilderStartDependencies
  ): AgentBuilderPluginStart {
    const { http } = core;
    const { licensing, inference } = startDependencies;

    startDependencies.cps?.cpsManager?.registerAppAccess(
      AGENTBUILDER_APP_ID,
      () => ProjectRoutingAccess.EDITABLE
    );

    const filesClient = startDependencies.files.filesClientFactory.asScoped(
      CHAT_ATTACHMENT_IMAGES_FILE_KIND
    );
    const binaryFilesClient = startDependencies.files.filesClientFactory.asScoped(
      CHAT_ATTACHMENT_BINARIES_FILE_KIND
    );

    const agentService = new AgentService({ http });
    const attachmentsService = new AttachmentsService({ http });
    const renderersService = new RenderersService();
    const conversationEventsService = new ConversationEventsService();

    const eventsService = new EventsService();
    const chatService = new ChatService({ http, events: eventsService });
    const conversationsService = new ConversationsService({ http });
    const conversationTemplatesService = new ConversationTemplatesService();
    const docLinksService = new DocLinksService(core.docLinks.links);
    const toolsService = new ToolsService({ http });
    const skillsService = new SkillsService({ http });
    const smlService = new SmlService({ http });
    const pluginsService = new PluginsService({ http });
    const oauthClientsService = new OAuthClientsService({ http });
    const spaceSettingsService = new SpaceSettingsService({ http });
    const accessChecker = new AgentBuilderAccessChecker({ licensing, inference });

    if (!this.setupServices) {
      throw new Error('plugin start called before plugin setup');
    }

    const { navigationService, usageCollection } = this.setupServices;

    const hasAgentBuilder = core.application.capabilities.agentBuilder?.show === true;
    const agentBuilderSidebar = core.chrome.sidebar.getApp('agentBuilder');
    this.sidebarOpenSubscription = agentBuilderSidebar.isOpen$().subscribe((isOpen) => {
      if (!isOpen) {
        this.activeSidebarRef = null;
        this.sidebarCallbacks = null;
        clearSidebarRuntimeContext();
      }
    });

    const { secondary } = core.application;
    const panelChat = secondary && new PanelChat(core.application, secondary);
    const openSidebarInternal = (options?: OpenSidebarInternalOptions) => {
      if (panelChat) return panelChat.open(options);

      const { conversationId, ...openOptions } = options ?? {};
      const config =
        Object.keys(openOptions).length > 0 ? openOptions : this.conversationActiveConfig;

      if (conversationId) {
        const storageKey = storageKeys.getLastConversationKey(config.sessionTag, config.agentId);
        window?.localStorage?.setItem(storageKey, JSON.stringify(conversationId));
      }

      // If already open, update props instead of creating new
      if (agentBuilderSidebar.isOpen() && this.activeSidebarRef && this.sidebarCallbacks) {
        this.sidebarCallbacks.updateProps(config);
        return { chatRef: this.activeSidebarRef };
      }

      // Set runtime context before opening
      setSidebarRuntimeContext({
        options: config,
        onRegisterCallbacks: (callbacks) => {
          this.sidebarCallbacks = callbacks;
        },
      });

      agentBuilderSidebar.open();

      const sidebarRef: ConversationSidebarRef = {
        close: agentBuilderSidebar.close,
      };

      this.activeSidebarRef = sidebarRef;
      return { chatRef: sidebarRef };
    };

    const openConversationDetails = async ({
      conversationId,
      onClose,
      onConversationUpdated,
      trailingActions,
    }: OpenConversationDetailsOptions): Promise<() => void> => {
      const { openConversationDetailsFlyout } =
        await import('./flyout/open_conversation_details_flyout');
      return openConversationDetailsFlyout({
        core,
        conversationsService,
        conversationTemplatesService,
        conversationId,
        onClose,
        onConversationUpdated,
        trailingActions,
      });
    };

    const internalServices: AgentBuilderInternalService = {
      panelChat,
      filesClient,
      binaryFilesClient,
      agentService,
      attachmentsService,
      renderersService,
      conversationEventsService,
      chatService,
      conversationsService,
      conversationTemplatesService,
      docLinksService,
      navigationService,
      toolsService,
      skillsService,
      smlService,
      pluginsService,
      oauthClientsService,
      spaceSettingsService,
      startDependencies,
      usageCollection,
      accessChecker,
      eventsService,
      isEarsEnabled: this.isEarsEnabled,
      isEarsExperimentalEnabled: this.isEarsExperimentalEnabled,
      isServerless: this.isServerless,
      openSidebarConversation: (options?: OpenSidebarInternalOptions) => {
        return openSidebarInternal(options);
      },
    };

    this.internalServices = internalServices;

    setSidebarServices(core, internalServices);

    const LazyConfiguredEmbeddableConversation = React.lazy(async () => {
      const { createEmbeddableConversation } =
        await import('./embeddable/create_embeddable_conversation');

      return {
        default: createEmbeddableConversation({
          services: internalServices,
          coreStart: core,
        }),
      };
    });

    const PublicEmbeddableConversation: React.FC<PublicEmbeddableConversationProps> = ({
      onClose,
      ariaLabelledBy,
      ...rest
    }) => (
      <React.Suspense fallback={null}>
        <LazyConfiguredEmbeddableConversation
          {...rest}
          onClose={onClose}
          ariaLabelledBy={ariaLabelledBy ?? 'agent-builder-embeddable-conversation'}
        />
      </React.Suspense>
    );

    const LazyConfiguredEmbeddableConversationInput = React.lazy(async () => {
      const { createEmbeddableConversationInput } =
        await import('./embeddable/create_embeddable_conversation_input');

      return {
        default: createEmbeddableConversationInput({
          services: internalServices,
          coreStart: core,
        }),
      };
    });

    const PublicEmbeddableConversationInput = React.forwardRef<
      EmbeddableConversationInputRef,
      PublicEmbeddableConversationInputProps
    >((props, ref) => (
      <React.Suspense fallback={null}>
        <LazyConfiguredEmbeddableConversationInput {...props} ref={ref} />
      </React.Suspense>
    ));

    this.experimentalDeepLinksSubscription = core.uiSettings
      .get$<boolean>(AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID)
      .pipe(distinctUntilChanged())
      .subscribe((experimentalFeaturesEnabled) => {
        this.appUpdater$.next(() => ({
          deepLinks: buildAgentBuilderDeepLinks(experimentalFeaturesEnabled),
        }));
      });

    const publicAttachmentsService = createPublicAttachmentContract({ attachmentsService });

    const agentBuilderService: AgentBuilderPluginStart = {
      agents: createPublicAgentsContract({ agentService }),
      attachments: publicAttachmentsService,
      conversationTemplates: createPublicConversationTemplatesContract({
        conversationTemplatesService,
        context: {
          attachmentsService: publicAttachmentsService,
          openSidebarConversation: (conversationId) => {
            openSidebarInternal({ conversationId });
          },
          openFullscreenConversation: (location) => {
            panelChat?.close();
            agentBuilderSidebar.close();
            return core.application.navigateToApp(AGENTBUILDER_APP_ID, {
              path: getConversationPath(location),
            });
          },
          getConversationUrl: (location) =>
            core.application.getUrlForApp(AGENTBUILDER_APP_ID, {
              path: getConversationPath(location),
              absolute: true,
            }),
        },
      }),
      renderers: createPublicRenderersContract({ renderersService }),
      tools: createPublicToolContract({ toolsService }),
      events: createPublicEventsContract({ eventsService }),
      conversationEvents: createPublicConversationEventsContract({ conversationEventsService }),
      conversations: createPublicConversationsContract({ conversationsService }),
      getAgentBuilderAccess: createPublicEmbeddableChatAccess({
        accessChecker,
        application: core.application,
      }),
      addAttachment: (attachment: AttachmentInput) => {
        if (panelChat?.isOpen()) {
          panelChat.updateAttachments((prev) => upsertAttachmentsIntoList(prev, [attachment]));
          return;
        }
        if (this.sidebarCallbacks) {
          this.sidebarCallbacks.addAttachment(attachment);
        }
      },
      removeAttachment: (attachmentId: string) => {
        if (panelChat?.isOpen()) {
          panelChat.updateAttachments((prev) => prev && removeAttachmentById(prev, attachmentId));
          return;
        }
        if (this.sidebarCallbacks) {
          this.sidebarCallbacks.removeAttachmentById(attachmentId);
        }
      },
      setChatConfig: (config: EmbeddableConversationProps) => {
        if (panelChat) return panelChat.setPage(config);
        // Set config until sidebar is next opened
        this.conversationActiveConfig = config;
        // If there is already an active sidebar, update its props
        if (this.activeSidebarRef && this.sidebarCallbacks) {
          this.sidebarCallbacks.updateProps(config);
          return { chatRef: this.activeSidebarRef };
        }
      },
      clearChatConfig: () => {
        if (panelChat) return panelChat.clearPage();
        this.conversationActiveConfig = {};
        if (this.activeSidebarRef && this.sidebarCallbacks) {
          // Removes the stale browserApiTools and conversationStarters of the page from the sidebar
          this.sidebarCallbacks.resetChatConfig();
        }
      },
      openChat: (options?: OpenConversationSidebarOptions) => {
        return openSidebarInternal(options);
      },
      toggleChat: (options?: OpenConversationSidebarOptions) => {
        if (panelChat) {
          if (panelChat.isOpen()) {
            panelChat.close();
          } else if (!secondary?.canDock()) {
            panelChat.open(options);
          }
          return;
        }
        if (agentBuilderSidebar.isOpen()) {
          agentBuilderSidebar.close();
          return;
        }

        openSidebarInternal(options);
      },
      updateAttachmentOrigin: (conversationId: string, attachmentId: string, origin: string) => {
        return attachmentsService.updateOrigin(conversationId, attachmentId, origin);
      },
      EmbeddableConversation: PublicEmbeddableConversation,
      EmbeddableConversationInput: PublicEmbeddableConversationInput,
      openConversationDetails,
    };

    if (hasAgentBuilder) {
      core.chrome.controls.aiButton.register({
        content: (
          <AgentBuilderNavControlInitiator
            coreStart={core}
            pluginsStart={startDependencies}
            agentBuilderService={agentBuilderService}
          />
        ),
      });
    }

    return agentBuilderService;
  }

  stop() {
    this.internalServices?.panelChat?.stop();
    this.experimentalDeepLinksSubscription?.unsubscribe();
    this.sidebarOpenSubscription?.unsubscribe();
  }
}
