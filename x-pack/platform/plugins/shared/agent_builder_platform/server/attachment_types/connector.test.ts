/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { Attachment } from '@kbn/agent-builder-common/attachments';
import {
  AttachmentType,
  type ConnectorAttachmentData,
} from '@kbn/agent-builder-common/attachments';
import type { AgentFormattedAttachment } from '@kbn/agent-builder-server/attachments';
import { formatSchemaForLlm } from '@kbn/agent-builder-server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { createConnectorAttachmentType } from './connector';
import { renderSurface, surfaceContext } from './test_utils';

jest.mock('@kbn/agent-builder-server', () => ({
  ...jest.requireActual('@kbn/agent-builder-server'),
  formatSchemaForLlm: jest.fn(),
}));

const mockListTypes = jest.fn();
const mockGetConnectorSpec = jest.fn();

interface TestAction {
  name: string;
  isTool: boolean;
  scope?: 'read' | 'write' | 'destroy';
  description?: string;
}

/** Makes the actions registry serve a spec for the type, and the client serve its action detail. */
const givenSpec = ({
  id,
  displayName,
  description,
  skill,
  actions,
}: {
  id: string;
  displayName: string;
  description: string;
  skill?: string;
  actions: TestAction[];
}) => {
  const summaries = actions.map(({ name, isTool, scope = 'read', description: actionText }) => ({
    name,
    isTool,
    scope,
    ...(actionText !== undefined ? { description: actionText } : {}),
  }));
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
        actions: summaries,
      },
    },
  ]);
  mockGetConnectorSpec.mockResolvedValue({
    ...(skill !== undefined ? { skill } : {}),
    actions: summaries.map((action) => ({ ...action, inputSchema: {} })),
  });
};

/** Makes the actions registry serve no spec for any type. */
const givenNoSpec = () => {
  mockListTypes.mockReturnValue([{ id: '.github' }]);
};

const formatSchemaForLlmMock = formatSchemaForLlm as jest.MockedFunction<typeof formatSchemaForLlm>;

const createAttachment = (
  data: ConnectorAttachmentData
): Attachment<AttachmentType.connector, ConnectorAttachmentData> => ({
  id: 'test-attachment-id',
  type: AttachmentType.connector,
  data,
});

const validData: ConnectorAttachmentData = {
  connector_id: 'connector-123',
  connector_name: 'My Github Connector',
  connector_type: '.github',
};

const formatContext = {
  request: httpServerMock.createKibanaRequest(),
  spaceId: 'default',
};

describe('connector attachment type', () => {
  const soClient = { get: jest.fn() };
  /** Makes the saved connector carry the given attributes, such as a pinned `specVersion`. */
  const givenConnector = (attributes: Record<string, unknown>) =>
    soClient.get.mockResolvedValue({
      id: 'connector-123',
      type: 'action',
      attributes: {
        name: 'My Github Connector',
        actionTypeId: '.github',
        config: {},
        ...attributes,
      },
      references: [],
    });
  const getActionsClientWithRequestMock = jest.fn(async () => ({
    getConnectorSpec: mockGetConnectorSpec,
  }));
  const getActionsStartMock = jest.fn(
    async () =>
      ({
        getActionsClientWithRequest: getActionsClientWithRequestMock,
        listTypes: mockListTypes,
      }) as unknown as ActionsPluginStart
  );
  const connectorType = createConnectorAttachmentType({
    getActionSavedObjectsClient: async () => soClient as never,
    getActionsStart: getActionsStartMock,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    givenNoSpec();
    givenConnector({});
  });

  describe('validate', () => {
    it('accepts valid connector data', () => {
      const result = connectorType.validate(validData, formatContext);
      expect(result).toEqual({ valid: true, data: validData });
    });

    it('rejects data missing connector_id', () => {
      const { connector_id: _, ...data } = validData;
      const result = connectorType.validate(data, formatContext);
      expect(result).toEqual({ valid: false, error: expect.any(String) });
    });

    it('rejects data missing connector_name', () => {
      const { connector_name: _, ...data } = validData;
      const result = connectorType.validate(data, formatContext);
      expect(result).toEqual({ valid: false, error: expect.any(String) });
    });

    it('rejects data missing connector_type', () => {
      const { connector_type: _, ...data } = validData;
      const result = connectorType.validate(data, formatContext);
      expect(result).toEqual({ valid: false, error: expect.any(String) });
    });
  });

  describe('format', () => {
    it('does no spec lookup and creates no actions client until a representation is requested', async () => {
      givenNoSpec();

      await connectorType.format(createAttachment(validData), formatContext);

      expect(getActionsStartMock).not.toHaveBeenCalled();
      expect(getActionsClientWithRequestMock).not.toHaveBeenCalled();
      expect(mockListTypes).not.toHaveBeenCalled();
      expect(mockGetConnectorSpec).not.toHaveBeenCalled();
      expect(soClient.get).not.toHaveBeenCalled();
    });

    it('creates no actions client when the connector type has no spec', async () => {
      givenNoSpec();
      const formatted = (await connectorType.format(
        createAttachment(validData),
        formatContext
      )) as AgentFormattedAttachment;

      await formatted.getRepresentation!();

      expect(getActionsClientWithRequestMock).not.toHaveBeenCalled();
    });

    it('reads the live pinned spec version of the connector', async () => {
      givenSpec({
        id: '.catalog-only',
        displayName: 'Catalog only',
        description: 'Not in the in-tree package',
        actions: [{ name: 'listThingsV1', isTool: true, description: 'List things (1.0)' }],
      });
      givenConnector({ actionTypeId: '.catalog-only', specVersion: '1.0' });

      const formatted = (await connectorType.format(
        createAttachment({ ...validData, connector_type: '.catalog-only' }),
        formatContext
      )) as AgentFormattedAttachment;
      const representation = (await formatted.getRepresentation!()) as { value: string };

      expect(soClient.get).toHaveBeenCalledWith('action', 'connector-123');
      expect(mockGetConnectorSpec).toHaveBeenCalledWith({
        id: '.catalog-only',
        specVersion: '1.0',
      });
      expect(representation.value).toContain('listThingsV1: List things (1.0)');
    });

    it('reads the default spec when the connector is not pinned', async () => {
      givenSpec({
        id: '.catalog-only',
        displayName: 'Catalog only',
        description: 'Not in the in-tree package',
        actions: [{ name: 'listThings', isTool: true }],
      });
      givenConnector({ actionTypeId: '.catalog-only' });

      const formatted = (await connectorType.format(
        createAttachment({ ...validData, connector_type: '.catalog-only' }),
        formatContext
      )) as AgentFormattedAttachment;
      await formatted.getRepresentation!();

      expect(mockGetConnectorSpec).toHaveBeenCalledWith({ id: '.catalog-only' });
    });

    it('reads the default spec when the live connector cannot be read', async () => {
      givenSpec({
        id: '.catalog-only',
        displayName: 'Catalog only',
        description: 'Not in the in-tree package',
        actions: [{ name: 'listThings', isTool: true, description: 'List things' }],
      });
      soClient.get.mockRejectedValue(new Error('Saved object not found'));

      const formatted = (await connectorType.format(
        createAttachment({ ...validData, connector_type: '.catalog-only' }),
        formatContext
      )) as AgentFormattedAttachment;
      const representation = (await formatted.getRepresentation!()) as { value: string };

      expect(mockGetConnectorSpec).toHaveBeenCalledTimes(1);
      expect(mockGetConnectorSpec).toHaveBeenCalledWith({ id: '.catalog-only' });
      expect(representation.value).toContain('listThings: List things');
    });

    it('keeps the connector metadata without listing sub-actions when the pinned version cannot be resolved', async () => {
      givenSpec({
        id: '.catalog-only',
        displayName: 'Catalog only',
        description: 'Not in the in-tree package',
        skill: 'List things first.',
        actions: [{ name: 'listThings', isTool: true, description: 'List things' }],
      });
      mockGetConnectorSpec.mockRejectedValue(new Error('Unknown spec_version'));
      givenConnector({ actionTypeId: '.catalog-only', specVersion: '9.9' });

      const formatted = (await connectorType.format(
        createAttachment({ ...validData, connector_type: '.catalog-only' }),
        formatContext
      )) as AgentFormattedAttachment;
      const representation = (await formatted.getRepresentation!()) as { value: string };

      expect(mockGetConnectorSpec).toHaveBeenCalledTimes(1);
      expect(mockGetConnectorSpec).toHaveBeenCalledWith({
        id: '.catalog-only',
        specVersion: '9.9',
      });
      expect(representation.value).toContain('Description: Not in the in-tree package');
      expect(representation.value).toContain('Connector ID: connector-123');
      expect(representation.value).not.toContain('listThings');
      expect(representation.value).not.toContain('List things first.');
    });

    it('reads a connector type that only exists in the actions plugin', async () => {
      givenSpec({
        id: '.catalog-only',
        displayName: 'Catalog only',
        description: 'Not in the in-tree package',
        skill: 'List things first.',
        actions: [{ name: 'listThings', isTool: true, description: 'List things' }],
      });

      const formatted = (await connectorType.format(
        createAttachment({ ...validData, connector_type: '.catalog-only' }),
        formatContext
      )) as AgentFormattedAttachment;
      const representation = (await formatted.getRepresentation!()) as { value: string };

      expect(mockGetConnectorSpec).toHaveBeenCalledWith({ id: '.catalog-only' });
      expect(representation.value).toContain('Description: Not in the in-tree package');
      expect(representation.value).toContain('listThings: List things');
      expect(representation.value).toContain('List things first.');
    });

    describe('getRepresentation', () => {
      it('returns text with connector name and description when no spec is found', async () => {
        givenNoSpec();

        const attachment = createAttachment(validData);
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const representation = await formatted.getRepresentation!();

        expect(representation).toEqual({
          type: 'text',
          value: expect.stringContaining('My Github Connector'),
        });
        expect((representation as { value: string }).value).toContain(
          'platform.core.execute_connector_sub_action'
        );
        expect((representation as { value: string }).value).toContain(
          '"connectorId":"connector-123"'
        );
      });

      it('uses metadata.description from connector spec when available', async () => {
        givenSpec({
          id: '.github',
          displayName: 'GitHub',
          description: 'Generic GitHub connector',
          actions: [],
        });

        const attachment = createAttachment(validData);
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const representation = (await formatted.getRepresentation!()) as { value: string };

        expect(representation.value).toContain('Generic GitHub connector');
        expect(representation.value).toContain('platform.core.execute_connector_sub_action');
      });

      it('falls back to connector_type when no spec is found', async () => {
        givenNoSpec();

        const attachment = createAttachment(validData);
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const representation = (await formatted.getRepresentation!()) as { value: string };

        expect(representation.value).toContain('Description: .github');
        expect(representation.value).toContain('"connectorId":"connector-123"');
      });

      it('lists sub-actions from ConnectorSpec when available', async () => {
        givenSpec({
          id: '.slack2',
          displayName: 'Slack',
          description: 'Search and send Slack messages',
          actions: [
            {
              name: 'searchMessages',
              isTool: true,
              scope: 'read',
              description: 'Search Slack messages',
            },
            {
              name: 'sendMessage',
              isTool: true,
              scope: 'read',
              description: 'Send a message to a channel',
            },
            { name: 'internalAction', isTool: false, scope: 'read', description: 'Internal only' },
          ],
        });
        formatSchemaForLlmMock.mockReturnValue('query (string, required): Search query');

        const attachment = createAttachment({
          ...validData,
          connector_type: '.slack2',
        });
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const representation = (await formatted.getRepresentation!()) as { value: string };

        expect(representation.value).toContain('execute_connector_sub_action');
        expect(representation.value).toContain('searchMessages: Search Slack messages');
        expect(representation.value).toContain('sendMessage: Send a message to a channel');
        expect(representation.value).not.toContain('internalAction');
        expect(representation.value).toContain('Connector ID: connector-123');
        expect(representation.value).toContain('Required JSON shape for tool');
        expect(representation.value).toContain(
          '"connectorId":"connector-123","subAction":"<sub-action name>","params":{ ... }'
        );
      });

      it('filters sub-actions by selected_actions allowlist', async () => {
        givenSpec({
          id: '.slack2',
          displayName: 'Slack',
          description: 'Slack connector',
          actions: [
            {
              name: 'searchMessages',
              isTool: true,
              scope: 'read',
              description: 'Search Slack messages',
            },
            {
              name: 'sendMessage',
              isTool: true,
              scope: 'read',
              description: 'Send a message to a channel',
            },
            { name: 'internalAction', isTool: false, scope: 'read', description: 'Internal only' },
          ],
        });
        formatSchemaForLlmMock.mockReturnValue('query (string, required): Search query');

        const attachment = createAttachment({
          ...validData,
          connector_type: '.slack2',
          selected_actions: ['sendMessage', 'internalAction'],
        });
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const representation = (await formatted.getRepresentation!()) as { value: string };

        expect(representation.value).toContain('sendMessage: Send a message to a channel');
        expect(representation.value).not.toContain('internalAction');
        expect(representation.value).not.toContain('searchMessages');
      });

      it('includes skill content when spec has skill', async () => {
        givenSpec({
          id: '.slack2',
          displayName: 'Slack',
          description: 'Slack connector',
          skill: 'Always resolve channel ID before sending a message.',
          actions: [
            { name: 'sendMessage', isTool: true, scope: 'read', description: 'Send a message' },
          ],
        });
        formatSchemaForLlmMock.mockReturnValue('No parameters');

        const attachment = createAttachment({
          ...validData,
          connector_type: '.slack2',
        });
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const representation = (await formatted.getRepresentation!()) as { value: string };

        expect(representation.value).toContain(
          'Always resolve channel ID before sending a message.'
        );
        expect(representation.value).not.toContain('Note: not every action may be available');
      });

      it('prepends a cross-reference note before skill content when selected_actions is restricted', async () => {
        givenSpec({
          id: '.slack2',
          displayName: 'Slack',
          description: 'Slack connector',
          skill: 'Always resolve channel ID before sending a message.',
          actions: [
            { name: 'sendMessage', isTool: true, scope: 'read', description: 'Send a message' },
          ],
        });
        formatSchemaForLlmMock.mockReturnValue('No parameters');

        const attachment = createAttachment({
          ...validData,
          connector_type: '.slack2',
          selected_actions: ['sendMessage'],
        });
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const representation = (await formatted.getRepresentation!()) as { value: string };

        expect(representation.value).toContain(
          'Note: not every action may be available on this instance.'
        );
        expect(representation.value).toContain('verify it appears in the list above');
        expect(representation.value).toContain(
          'Always resolve channel ID before sending a message.'
        );
      });

      describe('annotation hints', () => {
        beforeEach(() => {
          formatSchemaForLlmMock.mockReturnValue('channel (string, required): Channel name');
        });

        it('shows [WRITE] for a write-scoped action', async () => {
          givenSpec({
            id: '.slack2',
            displayName: 'Slack',
            description: 'Slack connector',
            actions: [
              {
                name: 'sendMessage',
                isTool: true,
                scope: 'write',
                description: 'Send a message to a channel',
              },
              {
                name: 'searchMessages',
                isTool: true,
                scope: 'read',
                description: 'Search messages',
              },
            ],
          });

          const attachment = createAttachment({ ...validData, connector_type: '.slack2' });
          const formatted = (await connectorType.format(
            attachment,
            formatContext
          )) as AgentFormattedAttachment;
          const representation = (await formatted.getRepresentation!()) as { value: string };

          expect(representation.value).toContain(
            'sendMessage [WRITE]: Send a message to a channel'
          );
          expect(representation.value).toMatch(/- searchMessages: Search messages/);
          expect(representation.value).not.toContain('searchMessages [');
        });

        it('shows [DESTROY] for a destroy-scoped action', async () => {
          givenSpec({
            id: '.slack2',
            displayName: 'Slack',
            description: 'Slack connector',
            actions: [
              {
                name: 'deleteMessage',
                isTool: true,
                scope: 'destroy',
                description: 'Delete a message',
              },
            ],
          });

          const attachment = createAttachment({ ...validData, connector_type: '.slack2' });
          const formatted = (await connectorType.format(
            attachment,
            formatContext
          )) as AgentFormattedAttachment;
          const representation = (await formatted.getRepresentation!()) as { value: string };

          expect(representation.value).toContain('deleteMessage [DESTROY]: Delete a message');
        });

        it('shows no hint tag for a read-only action with no annotations', async () => {
          givenSpec({
            id: '.slack2',
            displayName: 'Slack',
            description: 'Slack connector',
            actions: [
              {
                name: 'searchMessages',
                isTool: true,
                scope: 'read',
                description: 'Search messages',
              },
            ],
          });

          const attachment = createAttachment({ ...validData, connector_type: '.slack2' });
          const formatted = (await connectorType.format(
            attachment,
            formatContext
          )) as AgentFormattedAttachment;
          const representation = (await formatted.getRepresentation!()) as { value: string };

          expect(representation.value).toMatch(/- searchMessages: Search messages/);
          expect(representation.value).not.toContain('searchMessages [');
        });
      });
    });

    describe('getBoundedTools', () => {
      it('always returns empty array', async () => {
        givenNoSpec();

        const attachment = createAttachment(validData);
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const boundedTools = formatted.getBoundedTools!();

        expect(boundedTools).toEqual([]);
      });

      it('returns empty array when spec has sub-actions', async () => {
        givenSpec({
          id: '.slack2',
          displayName: 'Slack',
          description: 'Slack connector',
          actions: [
            { name: 'searchMessages', isTool: true, scope: 'read', description: 'Search messages' },
          ],
        });

        const attachment = createAttachment(validData);
        const formatted = (await connectorType.format(
          attachment,
          formatContext
        )) as AgentFormattedAttachment;
        const boundedTools = formatted.getBoundedTools!();

        expect(boundedTools).toEqual([]);
      });
    });
  });

  describe('getTools', () => {
    it('returns empty array', () => {
      expect(connectorType.getTools!()).toEqual([]);
    });
  });

  describe('getAgentDescription', () => {
    it('documents platform tool id and required JSON envelope', () => {
      const description = connectorType.getAgentDescription!();
      expect(description).toContain('platform.core.execute_connector_sub_action');
      expect(description).toContain('connectorId');
      expect(description).toContain('subAction');
      expect(description).toContain('params');
    });
  });

  describe('resolve', () => {
    const mockConnector = (attributes: Record<string, unknown>) =>
      soClient.get.mockResolvedValue({
        id: 'connector-123',
        type: 'action',
        attributes,
        references: [],
      });

    it('reads the connector by id as the requesting user', async () => {
      mockConnector({ name: 'My Github Connector', actionTypeId: '.github', config: {} });

      const result = await connectorType.resolve!('connector-123', formatContext as never);

      expect(soClient.get).toHaveBeenCalledWith('action', 'connector-123');
      expect(result).toEqual(validData);
    });
  });

  describe('resolve with a pinned spec version', () => {
    it('does not put the connector specVersion on the attachment data', async () => {
      givenConnector({ specVersion: '1.0' });

      const result = await connectorType.resolve!('connector-123', formatContext as never);

      expect(result).toEqual(validData);
      expect(result).not.toHaveProperty('spec_version');
    });
  });

  describe('isReadonly', () => {
    it('is true', () => {
      expect(connectorType.isReadonly).toBe(true);
    });
  });
});

describe('connector toSurfaceComposition', () => {
  const connectorType = createConnectorAttachmentType({
    getActionSavedObjectsClient: async () => ({}) as never,
    getActionsStart: async () =>
      ({
        getActionsClientWithRequest: async () => ({}),
        listTypes: mockListTypes,
      }) as unknown as ActionsPluginStart,
  });

  it('shows the spec description, and the type and actions as fields', async () => {
    givenSpec({
      id: '.github',
      displayName: 'GitHub',
      description: 'Generic GitHub connector',
      actions: [
        { name: 'searchIssues', isTool: true },
        { name: 'createIssue', isTool: true },
      ],
    });

    const composition = await connectorType.toSurfaceComposition?.(
      createAttachment({ ...validData, selected_actions: ['searchIssues'] }),
      surfaceContext
    );

    expect(composition).toEqual({
      type: 'view',
      title: 'My Github Connector',
      body: [
        { type: 'markdown', text: 'Generic GitHub connector' },
        {
          type: 'fields',
          items: [
            { label: 'Type', value: 'GitHub' },
            { label: 'Actions', value: 'searchIssues' },
          ],
        },
      ],
    });
    expect((await renderSurface(composition)).valid).toBe(true);
  });

  it('shows the type id without a spec', async () => {
    givenNoSpec();

    const composition = await connectorType.toSurfaceComposition?.(
      createAttachment(validData),
      surfaceContext
    );

    expect(composition?.body).toEqual([
      { type: 'fields', items: [{ label: 'Type', value: '.github' }] },
    ]);
  });
});
