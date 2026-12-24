/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, map } from 'rxjs';
import { z } from '@kbn/zod/v4';
import { storageKeys } from './application/storage_keys';
import type { CoreSetup, CoreStart, PluginInitializerContext } from '@kbn/core/public';
import type { AttachmentGroup } from '@kbn/agent-builder-common/attachments';
import { AgentBuilderPlugin } from './plugin';
import type {
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies,
  ConfigSchema,
} from './types';
import {
  clearSidebarRuntimeContext,
  setSidebarRuntimeContext,
  setSidebarServices,
} from './sidebar';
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

jest.mock('./sidebar', () => ({
  setSidebarServices: jest.fn(),
  setSidebarRuntimeContext: jest.fn(),
  clearSidebarRuntimeContext: jest.fn(),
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
  mocks: { updateProps?: jest.Mock } = {}
) => {
  start.openChat({});
  const [sidebarCtx] = jest.mocked(setSidebarRuntimeContext).mock.calls[0];
  const mockUpdateProps = mocks.updateProps ?? jest.fn();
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

  describe('two-panel chat', () => {
    const discover = { sessionTag: 'discover' };
    const discoverKey = storageKeys.getLastConversationKey(discover.sessionTag);
    const attachment = { type: 'text', id: 'draft', data: { text: 'query' } };
    let plugin: AgentBuilderPlugin;

    const setupPanel = (restored = false) => {
      const core = createMockCoreStart(createMockSidebarApp());
      const primary = new BehaviorSubject('discover');
      const panel = new BehaviorSubject<string | null>(restored ? 'agent_builder' : null);
      const full = new BehaviorSubject(false);
      const open = jest.fn((id: string) => {
        if (panel.value !== id) panel.next(id);
      });
      core.application.currentAppId$ = primary;
      core.application.secondary = {
        open,
        close: () => panel.next(null),
        getCurrentAppId: () => panel.value,
        currentAppId$: panel,
        isOpen: () => panel.value !== null,
        isOpen$: panel.pipe(map((id) => id !== null)),
        canDock: () => full.value,
        canDock$: full,
        promote: jest.fn(),
        dock: jest.fn(),
      };
      plugin = new AgentBuilderPlugin(createMockInitializerContext());
      plugin.setup(createMockCoreSetup(), createMockSetupDeps());
      const api = plugin.start(core, createMockStartDeps());
      const { panelChat } = jest.mocked(setSidebarServices).mock.calls[0][1];
      if (!panelChat) throw new Error('Expected panel chat');
      return { api, panelChat, open, panel, primary, full };
    };

    beforeEach(() => {
      jest.useFakeTimers();
      localStorage.clear();
    });

    afterEach(() => {
      plugin.stop();
      jest.useRealTimers();
      localStorage.clear();
    });

    it('uses page defaults on toggle, replaces them on explicit open and selectively clears live config', () => {
      const { api, panelChat, open } = setupPanel();
      const defaults = {
        ...discover,
        browserApiTools: [
          { id: 'tool', description: 'tool', schema: z.object({}), handler: jest.fn() },
        ],
        conversationStarters: [{ label: 'Explore' }],
        attachments: [attachment],
      };
      api.setChatConfig(defaults);
      expect(open).not.toHaveBeenCalled();
      api.toggleChat();
      expect(panelChat.config).toEqual(defaults);
      expect(setSidebarRuntimeContext).not.toHaveBeenCalled();
      panelChat.bindRoute(undefined, 'agent');
      api.clearChatConfig();
      expect(panelChat.config).toEqual({ ...discover, attachments: [attachment] });
      api.setChatConfig(defaults);
      api.openChat({ initialMessage: 'Hello', newConversation: true });
      expect(panelChat.config).toEqual({ initialMessage: 'Hello', newConversation: true });
      panelChat.resetInitialMessage();
      expect(panelChat.config?.initialMessage).toBeUndefined();
      api.toggleChat();
      api.toggleChat();
      expect(panelChat.config).toEqual(defaults);
    });

    it('stages before mount, upserts and removes by ID, and ignores closed or unrelated panels', () => {
      const { api, panelChat, panel } = setupPanel();
      api.addAttachment(attachment);
      const { chatRef } = api.openChat();
      expect(panelChat.config?.attachments).toBeUndefined();
      api.addAttachment(attachment);
      const updated = { ...attachment, data: { text: 'edited' } };
      api.addAttachment(updated);
      expect(panelChat.config?.attachments).toEqual([updated]);
      api.removeAttachment(attachment.id);
      expect(panelChat.config?.attachments).toEqual([]);
      panel.next('other');
      api.addAttachment(attachment);
      chatRef.close();
      expect(panel.value).toBe('other');
      expect(panelChat.config?.attachments).toEqual([]);
    });

    it('opens a known conversation with default settings and remembers it under the registered scope', () => {
      const { api, panelChat, open } = setupPanel();
      api.setChatConfig({ ...discover, newConversation: true, agentId: 'search' });
      api.openChat({ conversationId: 'A' });
      api.openChat({ conversationId: 'B', initialMessage: 'ignore' });
      expect(open).toHaveBeenLastCalledWith('agent_builder', {
        path: '/conversations/B?sidebarCollapsed=true',
      });
      expect(panelChat.config?.initialMessage).toBeUndefined();
      expect(localStorage.getItem(storageKeys.getLastConversationKey('discover', 'search'))).toBe(
        '"B"'
      );
    });

    it('switches session on normal navigation, then remembers the newly created conversation', () => {
      const { api, panelChat, primary, open } = setupPanel();
      const workflow = { sessionTag: 'workflow-editor:123' };
      const key = storageKeys.getLastConversationKey(workflow.sessionTag);
      localStorage.setItem(key, '"B"');
      api.setChatConfig(discover);
      api.openChat();
      panelChat.bindRoute('A', 'agent');
      primary.next('workflows');
      api.setChatConfig(workflow);
      expect(open).toHaveBeenLastCalledWith('agent_builder', {
        path: '/conversations/B?sidebarCollapsed=true',
      });
      panelChat.bindRoute('B', 'agent');
      api.setChatConfig({ ...workflow, newConversation: true });
      panelChat.bindRoute(undefined, 'agent');
      expect(localStorage.getItem(key)).toBe('"B"');
      panelChat.bindRoute('created', 'agent');
      expect(panelChat.config?.newConversation).toBeUndefined();
      expect(localStorage.getItem(key)).toBe('"created"');
      expect(localStorage.getItem(discoverKey)).toBe('"A"');
    });

    it('clears the remembered ID on a fresh new-chat open', () => {
      localStorage.setItem(discoverKey, '"A"');
      const { api, panelChat } = setupPanel();
      api.openChat({ ...discover, newConversation: true });
      panelChat.bindRoute(undefined, 'agent');
      expect(localStorage.getItem(discoverKey)).toBeNull();
    });

    it('updates the requested scope during startup but leaves management pages in place', () => {
      const { api, panelChat, open } = setupPanel();
      api.openChat();
      api.setChatConfig({ sessionTag: 'security', agentId: 'security-agent' });
      expect(open).toHaveBeenLastCalledWith('agent_builder', {
        path: '/agents/security-agent/conversations/new?sidebarCollapsed=true',
      });
      const unmount = panelChat.bindRoute(undefined, 'security-agent');
      unmount();
      open.mockClear();
      api.setChatConfig(discover);
      expect(open).not.toHaveBeenCalled();
      api.openChat();
      expect(open).toHaveBeenCalledTimes(1);
      expect(panelChat.config).toEqual(discover);
    });

    it('keeps C when docking, leaves A remembered and fires onClose only on a real close', () => {
      const { api, panelChat, primary, panel, full, open } = setupPanel();
      const onClose = jest.fn();
      api.openChat({ ...discover, onClose });
      panelChat.bindRoute('A', 'agent');
      panel.next(null);
      full.next(true);
      primary.next('agent_builder');
      api.clearChatConfig();
      jest.runOnlyPendingTimers();
      expect(onClose).not.toHaveBeenCalled();
      panelChat.bindRoute('C', 'agent');
      full.next(false);
      primary.next('discover');
      api.setChatConfig(discover);
      panel.next('agent_builder');
      panelChat.bindRoute('C', 'agent');
      api.clearChatConfig();
      api.setChatConfig({ ...discover, attachments: [attachment] });
      expect(panelChat.config?.attachments).toEqual([attachment]);
      expect(open).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(discoverKey)).toBe('"A"');
      panel.next(null);
      jest.runOnlyPendingTimers();
      expect(onClose).toHaveBeenCalledTimes(1);
      api.toggleChat();
      expect(open).toHaveBeenLastCalledWith('agent_builder', {
        path: '/conversations/A?sidebarCollapsed=true',
      });
    });

    it('preserves a refreshed route through repeated setup, then honours an explicit open', () => {
      localStorage.setItem(discoverKey, '"A"');
      const { api, panelChat, open } = setupPanel(true);
      panelChat.bindRoute('C', 'agent');
      api.setChatConfig(discover);
      api.clearChatConfig();
      api.setChatConfig(discover);
      expect(open).not.toHaveBeenCalled();
      expect(localStorage.getItem(discoverKey)).toBe('"A"');
      api.openChat({ conversationId: 'D' });
      expect(localStorage.getItem(discoverKey)).toBe('"D"');
    });
  });

  describe('openChat when sidebar is already open', () => {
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
