/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { AgentsStart } from '@kbn/agent-builder-server';
import type {
  ToolHandlerContext,
  ToolHandlerStandardReturn,
} from '@kbn/agent-builder-server/tools';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { createAttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { AgentBuilderConnectorFeatureId } from '@kbn/actions-plugin/common';
import { getConnectorSpec } from '@kbn/connector-specs';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { createListConnectorTypesTool } from './list_connector_types';
import { createProposeConnectorTool } from './propose_connector';
import { CONNECTOR_SETUP_ATTACHMENT_TYPE } from '../../../common/attachments';
import { createConnectorSetupAttachmentType } from '../../attachment_types/connector_setup';

jest.mock('@kbn/connector-specs', () => ({
  connectorsSpecs: {},
  getConnectorSpec: jest.fn(),
  isEarsExperimentalConnector: jest.fn().mockReturnValue(false),
  resolveActionScope: jest.fn().mockReturnValue('read'),
}));

const getConnectorSpecMock = getConnectorSpec as jest.MockedFunction<typeof getConnectorSpec>;

const githubSpec = {
  metadata: {
    id: '.github',
    displayName: 'GitHub',
    description: 'Search repositories and issues',
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },
  auth: { types: ['bearer', { type: 'oauth_authorization_code' }] },
  actions: {
    searchRepositories: { isTool: true, description: 'Search repos', handler: jest.fn() },
    internalAction: { isTool: false, description: 'Internal', handler: jest.fn() },
  },
  test: { handler: jest.fn(), enabled: false },
};

const makeActionsStart = (
  types: Array<{
    id: string;
    name: string;
    description?: string;
    minimumLicenseRequired?: string;
    isExperimental?: boolean;
    isSystemActionType?: boolean;
    isDeprecated?: boolean;
    enabledInConfig?: boolean;
    enabledInLicense?: boolean;
  }>
): ActionsPluginStart =>
  ({
    listTypes: jest.fn().mockReturnValue(
      types.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description ?? '',
        minimumLicenseRequired: t.minimumLicenseRequired ?? 'basic',
        isExperimental: t.isExperimental ?? false,
        isSystemActionType: t.isSystemActionType ?? false,
        isDeprecated: t.isDeprecated ?? false,
        enabled: true,
        enabledInConfig: t.enabledInConfig ?? true,
        enabledInLicense: t.enabledInLicense ?? true,
        supportedFeatureIds: ['agentBuilder'],
      }))
    ),
  }) as unknown as ActionsPluginStart;

/**
 * Build a minimal `ToolHandlerContext` carrying a real `AttachmentStateManager`
 * wired to the real `connector_setup` attachment type, so `propose_connector`
 * exercises the same validation pipeline the production runner uses (catching
 * drift between the tool schema and the attachment type's `validate`).
 */
const createTestContext = () => {
  const setupType = createConnectorSetupAttachmentType({
    getAgentsStart: async () => ({}) as AgentsStart,
    getActionsStart: async () => ({}) as ActionsPluginStart,
    logger: loggingSystemMock.createLogger(),
  });
  const attachments = createAttachmentStateManager([], {
    getTypeDefinition: (type) =>
      type === CONNECTOR_SETUP_ATTACHMENT_TYPE
        ? (setupType as unknown as AttachmentTypeDefinition)
        : undefined,
  });
  const context = { attachments } as unknown as ToolHandlerContext;
  return { context, attachments };
};

describe('connector-authoring inline tools', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('list_connector_types', () => {
    it('returns connector types from the actions registry, enriched with spec data', async () => {
      getConnectorSpecMock.mockImplementation((id) =>
        id === '.github' ? (githubSpec as never) : undefined
      );

      const actionsStart = makeActionsStart([
        {
          id: '.github',
          name: 'GitHub',
          minimumLicenseRequired: 'enterprise',
          isExperimental: true,
        },
      ]);
      const tool = createListConnectorTypesTool({ getActionsStart: async () => actionsStart });

      const result = (await tool.handler(
        {},
        {} as ToolHandlerContext
      )) as ToolHandlerStandardReturn;

      const [first] = result.results;
      expect(first.type).toBe(ToolResultType.other);
      const data = first.data as {
        connector_types: Array<Record<string, unknown>>;
        total: number;
      };
      expect(data.total).toBe(1);
      expect(actionsStart.listTypes).toHaveBeenCalledWith(AgentBuilderConnectorFeatureId);
      expect(data.connector_types[0]).toEqual(
        expect.objectContaining({
          connector_type: '.github',
          name: 'GitHub',
          auth_methods: ['bearer', 'oauth_authorization_code'],
          available_in_chat: true,
        })
      );
    });

    it('prefers spec display name over registry name when they differ', async () => {
      getConnectorSpecMock.mockReturnValue({
        metadata: {
          id: '.slack2',
          displayName: 'Slack (v2)',
          description: 'Slack connector',
          minimumLicense: 'gold',
          supportedFeatureIds: ['agentBuilder'],
        },
        actions: {},
        test: { handler: jest.fn(), enabled: false },
      } as never);

      const actionsStart = makeActionsStart([{ id: '.slack2', name: 'Slack' }]);
      const tool = createListConnectorTypesTool({ getActionsStart: async () => actionsStart });

      const result = (await tool.handler(
        {},
        {} as ToolHandlerContext
      )) as ToolHandlerStandardReturn;

      const data = result.results[0].data as {
        connector_types: Array<Record<string, unknown>>;
      };
      expect(data.connector_types[0]).toMatchObject({
        connector_type: '.slack2',
        name: 'Slack (v2)',
      });
    });

    it('returns non-spec connectors with basic registry metadata', async () => {
      getConnectorSpecMock.mockReturnValue(undefined);

      const actionsStart = makeActionsStart([
        {
          id: '.webhook',
          name: 'Webhook',
          description: 'Send a HTTP request',
          minimumLicenseRequired: 'gold',
        },
      ]);
      const tool = createListConnectorTypesTool({ getActionsStart: async () => actionsStart });

      const result = (await tool.handler(
        {},
        {} as ToolHandlerContext
      )) as ToolHandlerStandardReturn;

      const data = result.results[0].data as {
        connector_types: Array<Record<string, unknown>>;
        total: number;
      };
      expect(data.total).toBe(1);
      expect(data.connector_types[0]).toEqual(
        expect.objectContaining({
          connector_type: '.webhook',
          name: 'Webhook',
          description: 'Send a HTTP request',
          minimum_license: 'gold',
          auth_methods: [],
          available_in_chat: false,
        })
      );
    });

    it('omits tool_actions by default and includes them when requested', async () => {
      getConnectorSpecMock.mockReturnValue(githubSpec as never);
      const actionsStart = makeActionsStart([{ id: '.github', name: 'GitHub' }]);
      const tool = createListConnectorTypesTool({ getActionsStart: async () => actionsStart });

      const getFirst = async (input: Record<string, unknown>) => {
        const result = (await tool.handler(
          input,
          {} as ToolHandlerContext
        )) as ToolHandlerStandardReturn;
        return (result.results[0].data as { connector_types: Array<Record<string, unknown>> })
          .connector_types[0];
      };

      expect(await getFirst({})).not.toHaveProperty('tool_actions');
      expect(await getFirst({ include_tool_actions: true })).toMatchObject({
        tool_actions: [{ name: 'searchRepositories', description: 'Search repos' }],
      });
    });

    it('pages through the full list with limit and offset', async () => {
      getConnectorSpecMock.mockReturnValue(undefined);
      const actionsStart = makeActionsStart(
        ['a', 'b', 'c', 'd', 'e'].map((n) => ({ id: `.${n}`, name: n }))
      );
      const tool = createListConnectorTypesTool({ getActionsStart: async () => actionsStart });

      const getPage = async (input: Record<string, unknown>) => {
        const result = (await tool.handler(
          input,
          {} as ToolHandlerContext
        )) as ToolHandlerStandardReturn;
        return result.results[0].data as {
          connector_types: Array<{ name: string }>;
          total: number;
          next_offset: number | null;
        };
      };

      const names: string[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const page: Awaited<ReturnType<typeof getPage>> = await getPage({ limit: 2, offset });
        expect(page.total).toBe(5);
        names.push(...page.connector_types.map((t) => t.name));
        offset = page.next_offset;
      }
      expect(names).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('marks the MCP connector as available in chat despite having no connector-specs entry', async () => {
      getConnectorSpecMock.mockReturnValue(undefined);

      const actionsStart = makeActionsStart([{ id: '.mcp', name: 'MCP' }]);
      const tool = createListConnectorTypesTool({ getActionsStart: async () => actionsStart });

      const result = (await tool.handler(
        {},
        {} as ToolHandlerContext
      )) as ToolHandlerStandardReturn;

      const data = result.results[0].data as {
        connector_types: Array<Record<string, unknown>>;
      };
      expect(data.connector_types[0]).toMatchObject({
        connector_type: '.mcp',
        available_in_chat: true,
      });
    });

    it('excludes system action types, deprecated types, config-disabled types, and unlicensed types', async () => {
      getConnectorSpecMock.mockReturnValue(undefined);

      const actionsStart = makeActionsStart([
        { id: '.system', name: 'System', isSystemActionType: true },
        { id: '.deprecated', name: 'Deprecated', isDeprecated: true },
        { id: '.disabled', name: 'Disabled', enabledInConfig: false },
        { id: '.unlicensed', name: 'Unlicensed', enabledInLicense: false },
        { id: '.normal', name: 'Normal' },
      ]);
      const tool = createListConnectorTypesTool({ getActionsStart: async () => actionsStart });

      const result = (await tool.handler(
        {},
        {} as ToolHandlerContext
      )) as ToolHandlerStandardReturn;

      const data = result.results[0].data as {
        connector_types: Array<Record<string, unknown>>;
        total: number;
      };
      expect(data.total).toBe(1);
      expect(data.connector_types[0]).toMatchObject({ connector_type: '.normal' });
    });
  });

  describe('propose_connector', () => {
    it('creates a connector_setup attachment for a known connector type', async () => {
      getConnectorSpecMock.mockReturnValue(githubSpec as never);

      const actionsStart = makeActionsStart([{ id: '.github', name: 'GitHub' }]);
      const tool = createProposeConnectorTool({ getActionsStart: async () => actionsStart });
      const { context, attachments } = createTestContext();

      const result = (await tool.handler(
        { connector_type: '.github', reason: 'Investigate issues' },
        context
      )) as ToolHandlerStandardReturn;

      const [first] = result.results;
      expect(first.type).toBe(ToolResultType.other);
      const data = first.data as { attachment_id: string; version: number };
      expect(data.version).toBe(1);

      const stored = attachments.get(data.attachment_id);
      expect(stored?.type).toBe(CONNECTOR_SETUP_ATTACHMENT_TYPE);
      expect(stored?.data.data).toMatchObject({
        connector_type: '.github',
        connector_type_name: 'GitHub',
        reason: 'Investigate issues',
      });
    });

    it('creates a connector_setup attachment for a non-spec connector type', async () => {
      getConnectorSpecMock.mockReturnValue(undefined);

      const actionsStart = makeActionsStart([{ id: '.webhook', name: 'Webhook' }]);
      const tool = createProposeConnectorTool({ getActionsStart: async () => actionsStart });
      const { context, attachments } = createTestContext();

      const result = (await tool.handler(
        { connector_type: '.webhook' },
        context
      )) as ToolHandlerStandardReturn;

      const [first] = result.results;
      expect(first.type).toBe(ToolResultType.other);

      const stored = attachments.get((first.data as { attachment_id: string }).attachment_id);
      expect(stored?.data.data).toMatchObject({
        connector_type: '.webhook',
        connector_type_name: 'Webhook',
      });
    });

    it('returns an error for a connector type not in the registry', async () => {
      const actionsStart = makeActionsStart([]);
      const tool = createProposeConnectorTool({ getActionsStart: async () => actionsStart });
      const { context, attachments } = createTestContext();

      const result = (await tool.handler(
        { connector_type: '.nope' },
        context
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(attachments.getActive()).toHaveLength(0);
    });

    it('rejects system action types', async () => {
      const actionsStart = makeActionsStart([
        { id: '.system', name: 'System', isSystemActionType: true },
      ]);
      const tool = createProposeConnectorTool({ getActionsStart: async () => actionsStart });
      const { context, attachments } = createTestContext();

      const result = (await tool.handler(
        { connector_type: '.system' },
        context
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect(attachments.getActive()).toHaveLength(0);
    });

    it('rejects deprecated, config-disabled, and unlicensed connector types', async () => {
      const actionsStart = makeActionsStart([
        { id: '.deprecated', name: 'Deprecated', isDeprecated: true },
        { id: '.disabled', name: 'Disabled', enabledInConfig: false },
        { id: '.unlicensed', name: 'Unlicensed', enabledInLicense: false },
      ]);
      const tool = createProposeConnectorTool({ getActionsStart: async () => actionsStart });
      const { context, attachments } = createTestContext();

      for (const connectorType of ['.deprecated', '.disabled', '.unlicensed']) {
        const result = (await tool.handler(
          { connector_type: connectorType },
          context
        )) as ToolHandlerStandardReturn;

        expect(result.results[0].type).toBe(ToolResultType.error);
      }
      expect(attachments.getActive()).toHaveLength(0);
    });
  });
});
