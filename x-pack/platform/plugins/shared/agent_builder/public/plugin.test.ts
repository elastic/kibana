/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type { CoreSetup, CoreStart, PluginInitializerContext } from '@kbn/core/public';
import type { AttachmentGroup } from '@kbn/agent-builder-common/attachments';
import { AgentBuilderPlugin } from './plugin';
import type {
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies,
  ConfigSchema,
} from './types';
import { clearSidebarRuntimeContext, setSidebarRuntimeContext } from './sidebar';
import { SidebarConversation } from './sidebar/sidebar_conversation';
import type { OpenConversationSidebarOptions } from './sidebar/types';
import { createEmbeddableConversation } from './embeddable/create_embeddable_conversation';
import { AgentBuilderAccessChecker } from './services';
import { createPublicConversationTemplatesContract } from './services/conversation_templates';

jest.mock('./services/access', () => ({
  ...jest.requireActual('./services/access'),
  AgentBuilderAccessChecker: jest.fn(),
}));

const MockAgentBuilderAccessChecker = jest.mocked(AgentBuilderAccessChecker);

jest.mock('@kbn/shared-ux-utility', () => ({
  dynamic: jest.fn(() => () => null),
}));

jest.mock('./services', () => ({
  AgentService: jest.fn(),
  AttachmentsService: jest.fn(() => ({ addAttachmentType: jest.fn() })),
  RenderersService: jest.fn(() => ({ register: jest.fn() })),
  ConversationEventsService: jest.fn(() => ({
    register: jest.fn(),
    getUiDefinition: jest.fn(),
    has: jest.fn(),
    list: jest.fn().mockReturnValue([]),
  })),
  ChatService: jest.fn(),
  ConversationsService: jest.fn(),
  ConversationTemplatesService: jest.fn(() => ({
    registerTab: jest.fn(),
    getTab: jest.fn(),
    registerTemplateUIDefinition: jest.fn(),
    getTemplateUIDefinition: jest.fn(),
  })),
  DocLinksService: jest.fn(),
  NavigationService: jest.fn(),
  ToolsService: jest.fn(),
  SkillsService: jest.fn(),
  SmlService: jest.fn(),
  OAuthClientsService: jest.fn(),
  PluginsService: jest.fn(),
  EventsService: jest.fn(),
  SpaceSettingsService: jest.fn(),
  AgentBuilderAccessChecker: jest.fn(),
}));

jest.mock('./services/attachments', () => ({
  createPublicAttachmentContract: jest.fn(() => ({})),
}));

jest.mock('./services/conversation_templates', () => ({
  createPublicConversationTemplatesContract: jest.fn(() => ({})),
}));

jest.mock('./services/renderers', () => ({
  createPublicRenderersContract: jest.fn(() => ({})),
}));

jest.mock('./services/conversation_events', () => ({
  createPublicConversationEventsContract: jest.fn(() => ({})),
}));

jest.mock('./services/tools', () => ({
  createPublicToolContract: jest.fn(() => ({})),
}));

jest.mock('./services/agents', () => ({
  createPublicAgentsContract: jest.fn(() => ({})),
}));

jest.mock('./services/events', () => ({
  createPublicEventsContract: jest.fn(() => ({})),
}));

jest.mock('./register', () => ({
  registerApp: jest.fn(),
  registerAnalytics: jest.fn(),
  buildAgentBuilderDeepLinks: jest.fn(() => []),
}));

jest.mock('./locator/register_locators', () => ({
  registerLocators: jest.fn(),
}));

jest.mock('./step_types', () => ({
  registerWorkflowSteps: jest.fn(),
}));

jest.mock('./sidebar', () => {
  const sidebar = jest.requireActual<typeof import('./sidebar')>('./sidebar');
  return {
    ...sidebar,
    setSidebarRuntimeContext: jest.fn(sidebar.setSidebarRuntimeContext),
    clearSidebarRuntimeContext: jest.fn(sidebar.clearSidebarRuntimeContext),
  };
});

jest.mock('./embeddable/create_embeddable_conversation', () => ({
  createEmbeddableConversation: jest.fn(),
}));

jest.mock('./components/nav_control/lazy_agent_builder_nav_control', () => ({
  AgentBuilderNavControlInitiator: () => null,
}));

const createMockInitializerContext = (): PluginInitializerContext<ConfigSchema> =>
  ({
    logger: {
      get: jest.fn(() => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      })),
    },
    env: { packageInfo: { buildFlavor: 'traditional' } },
  }) as unknown as PluginInitializerContext<ConfigSchema>;

const createMockSidebarApp = () => {
  const isOpen$ = new BehaviorSubject(false);

  return {
    open: jest.fn(() => {
      isOpen$.next(true);
    }),
    close: jest.fn(() => {
      isOpen$.next(false);
    }),
    isOpen: jest.fn(() => isOpen$.getValue()),
    isOpen$: jest.fn(() => isOpen$),
    setIsOpen: (nextIsOpen: boolean) => {
      isOpen$.next(nextIsOpen);
    },
  };
};

const createMockCoreSetup = (): CoreSetup<AgentBuilderStartDependencies, AgentBuilderPluginStart> =>
  ({
    analytics: { reportEvent: jest.fn() },
    chrome: {
      sidebar: { registerApp: jest.fn() },
    },
  }) as unknown as CoreSetup<AgentBuilderStartDependencies, AgentBuilderPluginStart>;

const createMockCoreStart = (sidebarApp: ReturnType<typeof createMockSidebarApp>): CoreStart =>
  ({
    http: {},
    docLinks: { links: {} },
    application: {
      getUrlForApp: jest.fn(
        (appId: string, { path = '' }: { path?: string } = {}) =>
          `http://localhost:5601/app/${appId}${path}`
      ),
      navigateToApp: jest.fn(),
      capabilities: {
        navLinks: {},
        management: {},
        catalogue: {},
        agentBuilder: { show: false },
      },
    },
    chrome: {
      sidebar: { getApp: jest.fn(() => sidebarApp) },
      controls: { aiButton: { register: jest.fn() } },
    },
    uiSettings: {
      get$: jest.fn(() => new BehaviorSubject(false)),
    },
    analytics: { reportEvent: jest.fn() },
  }) as unknown as CoreStart;

const createMockSetupDeps = (): AgentBuilderSetupDependencies =>
  ({
    actions: { isEarsEnabled: false, isEarsExperimentalEnabled: false },
    management: { locator: {} },
    licenseManagement: undefined,
    share: {},
    workflowsExtensions: {},
    files: { registerFileKind: jest.fn() },
  }) as unknown as AgentBuilderSetupDependencies;

const createMockStartDeps = (): AgentBuilderStartDependencies =>
  ({
    licensing: {},
    inference: {},
    files: { filesClientFactory: { asScoped: jest.fn().mockReturnValue({}) } },
  }) as unknown as AgentBuilderStartDependencies;

const createMockAttachmentGroup = (overrides: Partial<AttachmentGroup> = {}): AttachmentGroup => ({
  type: 'group',
  id: 'test-group',
  label: '5 Alerts',
  items: [],
  ...overrides,
});

const openSidebarAndRegisterCallbacks = (
  start: AgentBuilderPluginStart,
  options: OpenConversationSidebarOptions = {}
) => {
  start.openChat(options);
  const [sidebarCtx] = jest.mocked(setSidebarRuntimeContext).mock.calls[0];
  const mockUpdateProps = jest.fn();
  sidebarCtx.onRegisterCallbacks?.({
    updateProps: mockUpdateProps,
    resetChatConfig: jest.fn(),
    addAttachment: jest.fn(),
    removeAttachmentById: jest.fn(),
  });
  return { mockUpdateProps };
};

describe('AgentBuilderPlugin', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    MockAgentBuilderAccessChecker.mockImplementation(
      () =>
        ({
          getAgentBuilderAccess: jest.fn().mockResolvedValue({
            hasRequiredLicense: true,
            hasLlmConnector: true,
          }),
        }) as unknown as AgentBuilderAccessChecker
    );
  });

  describe('getAgentBuilderAccess', () => {
    it('delegates to accessChecker.getAgentBuilderAccess when show privilege is granted', async () => {
      const getAgentBuilderAccess = jest.fn().mockResolvedValue({
        hasRequiredLicense: true,
        hasLlmConnector: true,
      });
      MockAgentBuilderAccessChecker.mockImplementation(
        () => ({ getAgentBuilderAccess }) as unknown as AgentBuilderAccessChecker
      );

      const sidebarApp = createMockSidebarApp();
      const coreStart = createMockCoreStart(sidebarApp);
      coreStart.application.capabilities = {
        ...coreStart.application.capabilities,
        agentBuilder: { show: true },
      };

      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(coreStart, createMockStartDeps());

      await expect(start.getAgentBuilderAccess()).resolves.toEqual({
        hasRequiredLicense: true,
        hasLlmConnector: true,
      });

      expect(getAgentBuilderAccess).toHaveBeenCalled();
    });

    it('returns denied access without calling getAgentBuilderAccess when show privilege is missing', async () => {
      const getAgentBuilderAccess = jest.fn();
      MockAgentBuilderAccessChecker.mockImplementation(
        () => ({ getAgentBuilderAccess }) as unknown as AgentBuilderAccessChecker
      );

      const sidebarApp = createMockSidebarApp();
      const coreStart = createMockCoreStart(sidebarApp);
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(coreStart, createMockStartDeps());

      await expect(start.getAgentBuilderAccess()).resolves.toEqual({
        hasRequiredLicense: false,
        hasLlmConnector: false,
      });

      expect(getAgentBuilderAccess).not.toHaveBeenCalled();
    });

    it('returns denied access when accessChecker.getAgentBuilderAccess resolves denied', async () => {
      const getAgentBuilderAccess = jest.fn().mockResolvedValue({
        hasRequiredLicense: false,
        hasLlmConnector: false,
      });
      MockAgentBuilderAccessChecker.mockImplementation(
        () => ({ getAgentBuilderAccess }) as unknown as AgentBuilderAccessChecker
      );

      const sidebarApp = createMockSidebarApp();
      const coreStart = createMockCoreStart(sidebarApp);
      coreStart.application.capabilities = {
        ...coreStart.application.capabilities,
        agentBuilder: { show: true },
      };

      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(coreStart, createMockStartDeps());

      await expect(start.getAgentBuilderAccess()).resolves.toEqual({
        hasRequiredLicense: false,
        hasLlmConnector: false,
      });

      expect(getAgentBuilderAccess).toHaveBeenCalled();
    });
  });

  describe('conversation template context', () => {
    const startAndGetContext = () => {
      const sidebarApp = createMockSidebarApp();
      const coreStart = createMockCoreStart(sidebarApp);
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      plugin.start(coreStart, createMockStartDeps());

      const [{ context }] = jest.mocked(createPublicConversationTemplatesContract).mock.calls[0];
      return { context, coreStart, sidebarApp };
    };

    it('builds the absolute URL of an agent-scoped conversation', () => {
      const { context, coreStart } = startAndGetContext();

      expect(context.getConversationUrl({ conversationId: 'conv-1', agentId: 'agent-1' })).toBe(
        'http://localhost:5601/app/agent_builder/agents/agent-1/conversations/conv-1'
      );
      expect(coreStart.application.getUrlForApp).toHaveBeenCalledWith('agent_builder', {
        path: '/agents/agent-1/conversations/conv-1',
        absolute: true,
      });
    });

    it('adds the details flag when asked to open the details flyout', () => {
      const { context } = startAndGetContext();

      expect(
        context.getConversationUrl({
          conversationId: 'conv-1',
          agentId: 'agent-1',
          openDetails: true,
        })
      ).toBe(
        'http://localhost:5601/app/agent_builder/agents/agent-1/conversations/conv-1?openConversationDetails=true'
      );
    });

    it('adds the collapsed-sidebar flag when asked to collapse the conversation list', () => {
      const { context } = startAndGetContext();

      expect(
        context.getConversationUrl({
          conversationId: 'conv-1',
          agentId: 'agent-1',
          openDetails: true,
          collapseSidebar: true,
        })
      ).toBe(
        'http://localhost:5601/app/agent_builder/agents/agent-1/conversations/conv-1?openConversationDetails=true&sidebarCollapsed=true'
      );
      expect(
        context.getConversationUrl({
          conversationId: 'conv-1',
          agentId: 'agent-1',
          collapseSidebar: true,
        })
      ).toBe(
        'http://localhost:5601/app/agent_builder/agents/agent-1/conversations/conv-1?sidebarCollapsed=true'
      );
    });

    it('navigates to the same path the URL is built from', async () => {
      const { context, coreStart, sidebarApp } = startAndGetContext();
      const location = {
        conversationId: 'conv-1',
        agentId: 'agent-1',
        openDetails: true,
        collapseSidebar: true,
      };

      await context.openFullscreenConversation(location);

      expect(sidebarApp.close).toHaveBeenCalledTimes(1);
      expect(coreStart.application.navigateToApp).toHaveBeenCalledWith('agent_builder', {
        path: '/agents/agent-1/conversations/conv-1?openConversationDetails=true&sidebarCollapsed=true',
      });
    });
  });

  describe('openChat', () => {
    const renderSidebar = (onClose: () => void) => {
      jest
        .mocked(createEmbeddableConversation)
        .mockReturnValue(({ onClose: closeSidebar }) =>
          createElement('button', { onClick: closeSidebar }, 'Close chat')
        );
      return render(createElement(SidebarConversation, { onClose }));
    };

    it('calls onClose when closing a sidebar opened with a conversation ID', () => {
      const sidebarApp = createMockSidebarApp();
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(createMockCoreStart(sidebarApp), createMockStartDeps());
      const onClose = jest.fn();

      start.openChat({ conversationId: 'conv-1', onClose });
      renderSidebar(sidebarApp.close);

      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
      expect(sidebarApp.close).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('should call updateProps with the new config when the sidebar is already open', () => {
      const sidebarApp = createMockSidebarApp();
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(createMockCoreStart(sidebarApp), createMockStartDeps());

      const { mockUpdateProps } = openSidebarAndRegisterCallbacks(start);
      const mockGroup = createMockAttachmentGroup();

      start.openChat({ newConversation: true, attachments: [mockGroup] });

      expect(mockUpdateProps).toHaveBeenCalledTimes(1);
      expect(mockUpdateProps).toHaveBeenCalledWith({
        newConversation: true,
        attachments: [mockGroup],
      });
    });

    it('preserves onClose when switching conversations and uses the page config again on reopen', () => {
      const sidebarApp = createMockSidebarApp();
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(createMockCoreStart(sidebarApp), createMockStartDeps());

      const pageScope = { sessionTag: 'security', agentId: 'security-agent' };
      const pageConfig = { ...pageScope, newConversation: true };
      start.setChatConfig(pageConfig);
      const onClose = jest.fn();
      const { mockUpdateProps } = openSidebarAndRegisterCallbacks(start, { onClose });
      const { unmount } = renderSidebar(sidebarApp.close);

      act(() => {
        start.openChat({ conversationId: 'conv-2', agentId: 'agent-1' });
      });

      const requestedChat = { conversationId: 'conv-2', conversationStorageScope: pageScope };
      expect(mockUpdateProps).toHaveBeenLastCalledWith(requestedChat);
      expect(sidebarApp.open).toHaveBeenCalledTimes(1);

      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
      expect(sidebarApp.close).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
      unmount();

      start.openChat();
      expect(sidebarApp.open).toHaveBeenCalledTimes(2);
      expect(jest.mocked(setSidebarRuntimeContext).mock.lastCall?.[0].options).toEqual(pageConfig);
    });
  });

  describe('the config of the page', () => {
    const startPlugin = () => {
      const sidebarApp = createMockSidebarApp();
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      return plugin.start(createMockCoreStart(sidebarApp), createMockStartDeps());
    };
    const openedOptions = () => jest.mocked(setSidebarRuntimeContext).mock.calls[0][0].options;

    it('opens the sidebar with the config set by the page, starters included', () => {
      const start = startPlugin();
      const conversationStarters = [{ label: 'Top errors' }];

      start.setChatConfig({ sessionTag: 'discover', conversationStarters });
      start.openChat();

      expect(openedOptions()).toEqual({ sessionTag: 'discover', conversationStarters });
    });

    it('resets the config of the page in a sidebar that is already open', () => {
      const start = startPlugin();
      start.openChat({});
      const [sidebarCtx] = jest.mocked(setSidebarRuntimeContext).mock.calls[0];
      const resetChatConfig = jest.fn();
      sidebarCtx.onRegisterCallbacks?.({
        updateProps: jest.fn(),
        resetChatConfig,
        addAttachment: jest.fn(),
        removeAttachmentById: jest.fn(),
      });

      start.clearChatConfig();

      expect(resetChatConfig).toHaveBeenCalledTimes(1);
    });
  });

  describe('when another sidebar app replaces Agent Builder', () => {
    it('opens on the first toggle', () => {
      const sidebarApp = createMockSidebarApp();
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(createMockCoreStart(sidebarApp), createMockStartDeps());

      start.openChat();
      sidebarApp.setIsOpen(false);
      start.toggleChat();

      expect(sidebarApp.open).toHaveBeenCalledTimes(2);
      expect(sidebarApp.close).not.toHaveBeenCalled();
    });

    it('clears runtime state when another sidebar app replaces Agent Builder', () => {
      const sidebarApp = createMockSidebarApp();
      const plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const start = plugin.start(createMockCoreStart(sidebarApp), createMockStartDeps());
      const { mockUpdateProps } = openSidebarAndRegisterCallbacks(start);
      jest.mocked(clearSidebarRuntimeContext).mockClear();

      sidebarApp.setIsOpen(false);
      start.setChatConfig({ newConversation: true });

      expect(clearSidebarRuntimeContext).toHaveBeenCalledTimes(1);
      expect(mockUpdateProps).not.toHaveBeenCalled();
    });
  });
});
