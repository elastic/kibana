/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorSpecSummary } from '@kbn/actions-plugin/common';
import {
  createConnectorSpecProvider,
  createPackageConnectorSpecProvider,
  type SpecActionsClient,
  type SpecActionsStart,
} from './connector_spec_provider';
import { formatSchemaForLlm } from './tools';

const SLACK_CONNECTOR_TYPE_ID = '.slack2';
const CATALOG_CONNECTOR_TYPE_ID = '.catalog-only';

const packageProvider = createPackageConnectorSpecProvider();

/** A connector that exists only in the actions plugin, with the full summary its registry serves. */
const catalogSummary: ConnectorSpecSummary = {
  id: CATALOG_CONNECTOR_TYPE_ID,
  displayName: 'Catalog only',
  description: 'Not in the in-tree package',
  minimumLicense: 'basic',
  isTechnicalPreview: false,
  supportedFeatureIds: ['workflows'],
  availability: {
    enabled: true,
    enabledInConfig: true,
    enabledInLicense: true,
    isDeprecated: false,
  },
  authTypeIds: ['api_key_header'],
  isTestable: false,
  hasInboundEvents: false,
  isInboundOnly: false,
  isEarsExperimental: false,
  actions: [{ name: 'listThings', description: 'List things', isTool: true, scope: 'read' }],
};

const catalogInputSchema = {
  type: 'object',
  properties: { query: { type: 'string', description: 'Search text' } },
  required: ['query'],
};

const actionsStart: SpecActionsStart = {
  listTypes: () => [
    { id: CATALOG_CONNECTOR_TYPE_ID, specSummary: catalogSummary },
    { id: '.stack' },
  ],
};

const actionsClient: jest.Mocked<SpecActionsClient> = {
  getConnectorSpec: jest.fn().mockResolvedValue({
    skill: 'List things before reading one.',
    actions: [{ ...catalogSummary.actions[0], inputSchema: catalogInputSchema }],
  }),
};

describe('connector spec providers', () => {
  beforeEach(() => {
    actionsClient.getConnectorSpec.mockClear();
  });

  describe('actions-backed provider', () => {
    const provider = createConnectorSpecProvider({
      source: 'actions',
      actionsStart,
      actionsClient,
    });

    it('resolves a connector type that only exists in the actions plugin', () => {
      expect(provider.getSpec(CATALOG_CONNECTOR_TYPE_ID)).toMatchObject({
        id: CATALOG_CONNECTOR_TYPE_ID,
        displayName: 'Catalog only',
        description: 'Not in the in-tree package',
        isTechnicalPreview: false,
        authTypeIds: ['api_key_header'],
        actions: catalogSummary.actions,
      });
      expect(provider.listSpecs().map(({ id }) => id)).toEqual([CATALOG_CONNECTOR_TYPE_ID]);
    });

    it('serves the declared detail fields with the actions and input schemas it was given', async () => {
      const detail = await provider.getSpecDetail(CATALOG_CONNECTOR_TYPE_ID);

      expect(detail).toEqual({
        id: CATALOG_CONNECTOR_TYPE_ID,
        displayName: 'Catalog only',
        description: 'Not in the in-tree package',
        isTechnicalPreview: false,
        authTypeIds: ['api_key_header'],
        skill: 'List things before reading one.',
        actions: [{ ...catalogSummary.actions[0], inputSchema: catalogInputSchema }],
      });
      expect(detail).not.toHaveProperty('availability');
      expect(actionsClient.getConnectorSpec).toHaveBeenCalledWith({
        id: CATALOG_CONNECTOR_TYPE_ID,
      });
    });

    it('lists the registry once per provider, however many lookups follow', () => {
      const listTypes = jest.fn(actionsStart.listTypes);
      const countingProvider = createConnectorSpecProvider({
        source: 'actions',
        actionsStart: { listTypes },
      });

      countingProvider.getSpec(CATALOG_CONNECTOR_TYPE_ID);
      countingProvider.getSpec('.stack');
      countingProvider.listSpecs();

      expect(listTypes).toHaveBeenCalledTimes(1);
    });

    it('returns undefined for types without a spec, without calling the client', async () => {
      expect(provider.getSpec('.stack')).toBeUndefined();
      expect(provider.getSpec('.unknown')).toBeUndefined();
      expect(await provider.getSpecDetail('.unknown')).toBeUndefined();
      expect(actionsClient.getConnectorSpec).not.toHaveBeenCalled();
    });
  });

  describe('source switch', () => {
    it('reads the in-tree package unless the actions source is selected', async () => {
      const defaultProvider = createConnectorSpecProvider({ actionsStart, actionsClient });

      expect(defaultProvider.getSpec(CATALOG_CONNECTOR_TYPE_ID)).toBeUndefined();
      expect(defaultProvider.getSpec(SLACK_CONNECTOR_TYPE_ID)).toBeDefined();
      expect(packageProvider.getSpec(CATALOG_CONNECTOR_TYPE_ID)).toBeUndefined();
      expect(await packageProvider.getSpecDetail('.unknown')).toBeUndefined();
    });
  });

  it.each(['listChannels', 'resolveChannelId', 'listUserConversations'])(
    'package provider lists the parameters of slack %s instead of an empty schema',
    async (actionName) => {
      const detail = await packageProvider.getSpecDetail(SLACK_CONNECTOR_TYPE_ID);
      const action = detail?.actions.find(({ name }) => name === actionName);

      expect(action).toBeDefined();
      expect(formatSchemaForLlm(action!.inputSchema)).not.toBe('No parameters');
    }
  );
});
