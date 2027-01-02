/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { SmlListItem } from '@kbn/agent-builder-sml-plugin/server';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import { CONNECTOR_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { createConnectorSmlType } from './connector';

jest.mock('../skills/connector_authoring/utils', () => ({
  isChatCallableConnectorType: jest.fn(),
}));

const mockListTypes = jest.fn();

interface TestAction {
  name: string;
  isTool: boolean;
  description?: string;
  supportedAuthTypes?: string[];
}

/** Makes the actions registry serve a spec summary for the connector type. */
const givenSpec = ({
  id,
  displayName,
  description,
  actions = [],
}: {
  id: string;
  displayName: string;
  description: string;
  actions?: TestAction[];
}) => {
  mockListTypes.mockReturnValue([
    {
      id,
      specSummary: {
        id,
        displayName,
        description,
        isTechnicalPreview: false,
        authTypeIds: [],
        isEarsExperimental: false,
        actions: actions.map((action) => ({ scope: 'read', ...action })),
      },
    },
  ]);
};

const { isChatCallableConnectorType } = jest.requireMock('../skills/connector_authoring/utils');

const mockFinder = {
  find: jest.fn(),
  close: jest.fn().mockResolvedValue(undefined),
};

const mockSavedObjectsClient = {
  get: jest.fn(),
  find: jest.fn(),
  bulkGet: jest.fn(),
  createPointInTimeFinder: jest.fn().mockReturnValue(mockFinder),
};

const mockGetActionSavedObjectsClient = jest.fn().mockResolvedValue(mockSavedObjectsClient);
const mockLogger = loggingSystemMock.createLogger();

const createContext = () => ({
  logger: loggingSystemMock.createLogger(),
  savedObjectsClient: mockSavedObjectsClient as any,
});

const createAttachmentContext = () => ({
  request: httpServerMock.createKibanaRequest(),
  spaceId: 'default',
});

async function collectPages(iterable: AsyncIterable<SmlListItem[]>): Promise<SmlListItem[]> {
  const items: SmlListItem[] = [];
  for await (const page of iterable) {
    items.push(...page);
  }
  return items;
}

describe('connectorSmlType', () => {
  const connectorSmlType = createConnectorSmlType({
    getActionSavedObjectsClient: mockGetActionSavedObjectsClient,
    getActionsStart: async () => ({ listTypes: mockListTypes }) as unknown as ActionsPluginStart,
    logger: mockLogger,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockListTypes.mockReturnValue([]);
  });

  describe('id', () => {
    it('equals CONNECTOR_KI_TYPE', () => {
      expect(connectorSmlType.id).toBe(CONNECTOR_KI_TYPE);
    });
  });

  describe('list', () => {
    const makeSo = (
      id: string,
      namespaces: string[],
      updatedAt: string,
      actionTypeId = '.mcp'
    ) => ({
      id,
      updated_at: updatedAt,
      namespaces,
      attributes: { actionTypeId },
    });

    beforeEach(() => {
      mockFinder.find.mockReset();
      mockFinder.close.mockReset().mockResolvedValue(undefined);
      isChatCallableConnectorType.mockReturnValue(true);
    });

    it('yields items from a single page', async () => {
      async function* singlePage() {
        yield {
          saved_objects: [
            makeSo('conn-1', ['default'], '2024-01-01T00:00:00.000Z'),
            makeSo('conn-2', ['space-a'], '2024-01-02T00:00:00.000Z'),
          ],
        };
      }
      mockFinder.find.mockReturnValue(singlePage());

      const result = await collectPages(connectorSmlType.list(createContext() as never));

      expect(result).toEqual([
        { id: 'conn-1', updatedAt: '2024-01-01T00:00:00.000Z', spaces: ['default'] },
        { id: 'conn-2', updatedAt: '2024-01-02T00:00:00.000Z', spaces: ['space-a'] },
      ]);
    });

    it('yields items across multiple pages', async () => {
      async function* twoPages() {
        yield { saved_objects: [makeSo('conn-1', ['default'], '2024-01-01T00:00:00.000Z')] };
        yield { saved_objects: [makeSo('conn-2', ['default'], '2024-01-02T00:00:00.000Z')] };
      }
      mockFinder.find.mockReturnValue(twoPages());

      const result = await collectPages(connectorSmlType.list(createContext() as never));

      expect(result).toHaveLength(2);
      expect(result.map((r) => r.id)).toEqual(['conn-1', 'conn-2']);
    });

    it('yields nothing when there are no connectors', async () => {
      async function* empty() {}
      mockFinder.find.mockReturnValue(empty());

      const result = await collectPages(connectorSmlType.list(createContext() as never));
      expect(result).toEqual([]);
    });

    it('calls createPointInTimeFinder with action type across all namespaces', async () => {
      async function* empty() {}
      mockFinder.find.mockReturnValue(empty());

      await collectPages(connectorSmlType.list(createContext() as never));

      expect(mockSavedObjectsClient.createPointInTimeFinder).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'action', namespaces: ['*'] })
      );
    });

    it('closes the finder after iteration completes', async () => {
      async function* singlePage() {
        yield { saved_objects: [makeSo('conn-1', ['default'], '2024-01-01T00:00:00.000Z')] };
      }
      mockFinder.find.mockReturnValue(singlePage());

      await collectPages(connectorSmlType.list(createContext() as never));

      expect(mockFinder.close).toHaveBeenCalledTimes(1);
    });

    it('closes the finder even when iteration throws', async () => {
      async function* throwing() {
        yield { saved_objects: [makeSo('conn-1', ['default'], '2024-01-01T00:00:00.000Z')] };
        throw new Error('ES error');
      }
      mockFinder.find.mockReturnValue(throwing());

      await expect(collectPages(connectorSmlType.list(createContext() as never))).rejects.toThrow(
        'ES error'
      );

      expect(mockFinder.close).toHaveBeenCalledTimes(1);
    });

    it('propagates error when createPointInTimeFinder throws (e.g. action type mappings absent)', async () => {
      mockSavedObjectsClient.createPointInTimeFinder.mockImplementationOnce(() => {
        throw new Error("Unknown saved object type: 'action' is not a registered type");
      });

      await expect(collectPages(connectorSmlType.list(createContext() as never))).rejects.toThrow(
        "Unknown saved object type: 'action' is not a registered type"
      );
    });

    it('falls back to empty spaces array when namespaces is undefined', async () => {
      async function* singlePage() {
        yield {
          saved_objects: [
            {
              id: 'conn-1',
              updated_at: '2024-01-01T00:00:00.000Z',
              attributes: { actionTypeId: '.mcp' },
            },
          ],
        };
      }
      mockFinder.find.mockReturnValue(singlePage());

      const result = await collectPages(connectorSmlType.list(createContext() as never));

      expect(result[0].spaces).toEqual([]);
    });

    it('excludes connectors whose actionTypeId is not chat-callable', async () => {
      isChatCallableConnectorType.mockImplementation((id: string) => id === '.mcp');

      async function* singlePage() {
        yield {
          saved_objects: [
            makeSo('conn-chat', ['default'], '2024-01-01T00:00:00.000Z', '.mcp'),
            makeSo('conn-nonchat', ['default'], '2024-01-02T00:00:00.000Z', '.email'),
          ],
        };
      }
      mockFinder.find.mockReturnValue(singlePage());

      const result = await collectPages(connectorSmlType.list(createContext() as never));

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('conn-chat');
    });

    it('passes actionTypeId to isChatCallableConnectorType for each connector', async () => {
      async function* singlePage() {
        yield {
          saved_objects: [
            makeSo('conn-1', ['default'], '2024-01-01T00:00:00.000Z', '.slack'),
            makeSo('conn-2', ['default'], '2024-01-02T00:00:00.000Z', '.mcp'),
          ],
        };
      }
      mockFinder.find.mockReturnValue(singlePage());

      await collectPages(connectorSmlType.list(createContext() as never));

      expect(isChatCallableConnectorType).toHaveBeenCalledWith('.slack', expect.anything());
      expect(isChatCallableConnectorType).toHaveBeenCalledWith('.mcp', expect.anything());
    });

    it('yields nothing when no connectors pass the chat-callable filter', async () => {
      isChatCallableConnectorType.mockReturnValue(false);

      async function* singlePage() {
        yield {
          saved_objects: [
            makeSo('conn-1', ['default'], '2024-01-01T00:00:00.000Z', '.email'),
            makeSo('conn-2', ['default'], '2024-01-02T00:00:00.000Z', '.pagerduty'),
          ],
        };
      }
      mockFinder.find.mockReturnValue(singlePage());

      const result = await collectPages(connectorSmlType.list(createContext() as never));

      expect(result).toEqual([]);
    });
  });

  describe('getSmlEntry', () => {
    it('returns chunk with connector name and description in content', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: { name: 'My MCP Connector', actionTypeId: '.mcp' },
        references: [],
      });

      givenSpec({
        id: '.mcp',
        displayName: 'MCP',
        description: 'Model Context Protocol connector',
      });

      const result = await connectorSmlType.getSmlEntry!('conn-1', createContext() as never);

      expect(mockSavedObjectsClient.get).toHaveBeenCalledWith('action', 'conn-1');
      expect(result).toEqual({
        type: 'connector',
        title: 'My MCP Connector',
        content: 'My MCP Connector\nMCP\nModel Context Protocol connector',
      });
      expect(result).not.toHaveProperty('permissions');
    });

    it('returns undefined on error and logs warning', async () => {
      mockSavedObjectsClient.get.mockRejectedValue(new Error('Not found'));
      const context = createContext();

      const result = await connectorSmlType.getSmlEntry!('missing-conn', context as never);

      expect(result).toBeUndefined();
      expect(context.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("failed to get data for 'missing-conn'")
      );
    });

    it('deduplicates content parts when name and displayName overlap', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: { name: 'MCP', actionTypeId: '.mcp' },
        references: [],
      });

      givenSpec({
        id: '.mcp',
        displayName: 'MCP',
        description: 'Model Context Protocol connector',
      });

      const result = await connectorSmlType.getSmlEntry!('conn-1', createContext() as never);

      // 'MCP' should appear only once even though name === displayName
      expect(result!.content).toBe('MCP\nModel Context Protocol connector');
    });

    it('includes sub-action descriptions when spec has actions', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: { name: 'My Slack', actionTypeId: '.slack2' },
        references: [],
      });

      givenSpec({
        id: '.slack2',
        displayName: 'Slack',
        description: 'Search and send Slack messages',
        actions: [
          { name: 'searchMessages', isTool: true, description: 'Search Slack messages' },
          { name: 'sendMessage', isTool: true, description: 'Send a message to a channel' },
          { name: 'internalAction', isTool: false, description: 'Internal only' },
        ],
      });

      const result = await connectorSmlType.getSmlEntry!('conn-1', createContext() as never);

      expect(result!.content).toContain('searchMessages: Search Slack messages');
      expect(result!.content).toContain('sendMessage: Send a message to a channel');
      expect(result!.content).not.toContain('internalAction');
      expect(result!.content).not.toContain('Only these actions are callable:');
    });

    it('includes only sub-actions the auth type can run', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: {
          name: 'My Slack',
          actionTypeId: '.slack2',
          config: { authType: 'webhook' },
        },
        references: [],
      });

      givenSpec({
        id: '.slack2',
        displayName: 'Slack',
        description: 'Slack connector',
        actions: [
          {
            name: 'searchMessages',
            isTool: true,
            description: 'Search',
            supportedAuthTypes: ['bearer'],
          },
          {
            name: 'sendMessage',
            isTool: true,
            description: 'Send',
            supportedAuthTypes: ['bearer', 'webhook'],
          },
        ],
      });

      const result = await connectorSmlType.getSmlEntry!('conn-1', createContext() as never);

      expect(result!.content).toContain('Only these actions are callable:\nsendMessage: Send');
      expect(result!.content).not.toContain('searchMessages');
    });

    it('handles missing optional fields gracefully', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: { name: 'Basic Connector', actionTypeId: '.unknown' },
        references: [],
      });

      mockListTypes.mockReturnValue([]);

      const result = await connectorSmlType.getSmlEntry!('conn-1', createContext() as never);

      expect(result).toEqual({
        type: 'connector',
        title: 'Basic Connector',
        content: 'Basic Connector\n.unknown',
      });
    });
  });

  describe('getPermissions', () => {
    it('returns the ai_index:connector/read action', () => {
      const permissions = connectorSmlType.getPermissions!('conn-1', createContext() as never);
      expect(permissions).toEqual({
        kibana: { privileges: { name: ['ai_index:connector/read'] } },
      });
    });
  });

  describe('toAttachment', () => {
    it('returns connector attachment data', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: { name: 'My MCP Connector', actionTypeId: '.mcp' },
        references: [],
      });

      const result = await connectorSmlType.toAttachment!(
        { references: [{ uri: 'connector://conn-1', relation: 'derived_from' }] } as never,
        createAttachmentContext() as never
      );

      expect(result).toEqual({
        type: AttachmentType.connector,
        origin: 'conn-1',
        data: {
          connector_id: 'conn-1',
          connector_name: 'My MCP Connector',
          connector_type: '.mcp',
        },
      });
    });

    it('includes the auth type of the connector', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: { name: 'Slack', actionTypeId: '.slack2', config: { authType: 'webhook' } },
        references: [],
      });

      const result = await connectorSmlType.toAttachment!(
        { references: [{ uri: 'connector://conn-1', relation: 'derived_from' }] } as never,
        createAttachmentContext() as never
      );

      expect(result).toMatchObject({ data: { auth_type: 'webhook' } });
    });

    it('returns undefined and logs warning when connector is not found', async () => {
      mockSavedObjectsClient.get.mockRejectedValue(new Error('Not found'));

      const result = await connectorSmlType.toAttachment!(
        { references: [{ uri: 'connector://missing-conn', relation: 'derived_from' }] } as never,
        createAttachmentContext() as never
      );

      expect(result).toBeUndefined();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("failed to convert 'missing-conn' to attachment")
      );
    });

    it('defaults connector_name to origin_id when name attribute is missing', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'conn-1',
        type: 'action',
        attributes: { actionTypeId: '.mcp' },
        references: [],
      });

      const result = await connectorSmlType.toAttachment!(
        { references: [{ uri: 'connector://conn-1', relation: 'derived_from' }] } as never,
        createAttachmentContext() as never
      );

      expect(result).toEqual({
        type: AttachmentType.connector,
        origin: 'conn-1',
        data: {
          connector_id: 'conn-1',
          connector_name: 'conn-1',
          connector_type: '.mcp',
        },
      });
    });
  });

  describe('searchByTitle', () => {
    const connector = (id: string, name: string, actionTypeId = '.github') => ({
      id,
      attributes: { name, actionTypeId },
    });

    const search = async (
      title: string,
      constraints?: { connector: { ids?: string[] } },
      size = 10
    ) => {
      const context = {
        ...createAttachmentContext(),
        savedObjectsClient: {} as never,
      };
      return connectorSmlType.searchByTitle!({ title, size, constraints }, context);
    };

    beforeEach(() => {
      isChatCallableConnectorType.mockImplementation((type: string) => type !== '.index');
      mockSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [
          connector('c-1', 'Sales GitHub'),
          connector('c-2', 'Other'),
          connector('c-3', 'Sales index', '.index'),
        ],
      });
    });

    it('lists the callable connectors whose name matches, as the user, when the agent has no list', async () => {
      expect(await search('SALES')).toEqual([{ originId: 'c-1', title: 'Sales GitHub' }]);

      expect(mockGetActionSavedObjectsClient).toHaveBeenCalled();
      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'action' })
      );
    });

    describe('when the agent has a list of connectors', () => {
      beforeEach(() => {
        mockSavedObjectsClient.bulkGet.mockResolvedValue({
          saved_objects: [
            connector('c-2', 'Other'),
            connector('c-1', 'Sales GitHub'),
            connector('c-3', 'Sales index', '.index'),
            { id: 'gone', error: { statusCode: 404, message: 'Not found' } },
          ],
        });
      });

      it('reads only those connectors, skipping missing ones and types the agent cannot call', async () => {
        const ids = ['c-2', 'c-1', 'c-3', 'gone'];

        expect(await search('', { connector: { ids } })).toEqual([
          { originId: 'c-2', title: 'Other' },
          { originId: 'c-1', title: 'Sales GitHub' },
        ]);
        expect(mockSavedObjectsClient.bulkGet).toHaveBeenCalledWith(
          ids.map((id) => ({ type: 'action', id, fields: ['name', 'actionTypeId'] }))
        );
        expect(mockSavedObjectsClient.find).not.toHaveBeenCalled();
      });

      it('reads nothing when the agent has no connectors', async () => {
        expect(await search('', { connector: { ids: [] } })).toEqual([]);
        expect(mockSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
        expect(mockSavedObjectsClient.find).not.toHaveBeenCalled();
      });
    });
  });
});
