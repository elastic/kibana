/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorSpecSummary } from '@kbn/actions-plugin/common';
import {
  createConnectorSpecProvider,
  type SpecActionsClient,
  type SpecActionsStart,
} from './connector_spec_provider';

const CATALOG_CONNECTOR_TYPE_ID = '.catalog-only';

/** A connector that exists only in the actions plugin, with the full summary its registry serves. */
const catalogSummary: ConnectorSpecSummary = {
  id: CATALOG_CONNECTOR_TYPE_ID,
  displayName: 'Catalog only',
  description: 'Not in the in-tree package',
  icon: '/internal/actions/icons/catalog-only',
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
  isEarsExperimental: true,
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

describe('connector spec provider', () => {
  beforeEach(() => {
    actionsClient.getConnectorSpec.mockClear();
  });

  const provider = createConnectorSpecProvider({ actionsStart, actionsClient });

  it('resolves a connector type that only exists in the actions plugin', () => {
    expect(provider.getSpec(CATALOG_CONNECTOR_TYPE_ID)).toMatchObject({
      id: CATALOG_CONNECTOR_TYPE_ID,
      displayName: 'Catalog only',
      description: 'Not in the in-tree package',
      icon: '/internal/actions/icons/catalog-only',
      isTechnicalPreview: false,
      isEarsExperimental: true,
      authTypeIds: ['api_key_header'],
      actions: catalogSummary.actions,
    });
    expect(provider.listSpecs().map(({ id }) => id)).toEqual([CATALOG_CONNECTOR_TYPE_ID]);
  });

  it('does not serve in-tree specs the actions plugin does not list', () => {
    expect(provider.getSpec('.slack2')).toBeUndefined();
  });

  it('serves the declared detail fields with the actions and input schemas it was given', async () => {
    const detail = await provider.getSpecDetail(CATALOG_CONNECTOR_TYPE_ID);

    expect(detail).toEqual({
      id: CATALOG_CONNECTOR_TYPE_ID,
      displayName: 'Catalog only',
      description: 'Not in the in-tree package',
      icon: '/internal/actions/icons/catalog-only',
      isTechnicalPreview: false,
      isEarsExperimental: true,
      authTypeIds: ['api_key_header'],
      skill: 'List things before reading one.',
      actions: [{ ...catalogSummary.actions[0], inputSchema: catalogInputSchema }],
    });
    expect(detail).not.toHaveProperty('availability');
    expect(actionsClient.getConnectorSpec).toHaveBeenCalledWith({
      id: CATALOG_CONNECTOR_TYPE_ID,
    });
  });

  it('forwards the pinned specVersion and prefers the version fields over the summary', async () => {
    actionsClient.getConnectorSpec.mockResolvedValueOnce({
      metadata: {
        displayName: 'Catalog only v1.0',
        description: 'Older version',
        icon: 'plugs',
        isTechnicalPreview: true,
      },
      authTypeIds: ['none'],
      isEarsExperimental: false,
      actions: [{ name: 'oldThing', isTool: true, scope: 'read', inputSchema: {} }],
    });

    const detail = await provider.getSpecDetail(CATALOG_CONNECTOR_TYPE_ID, {
      specVersion: '1.0',
    });

    expect(actionsClient.getConnectorSpec).toHaveBeenCalledWith({
      id: CATALOG_CONNECTOR_TYPE_ID,
      specVersion: '1.0',
    });
    expect(detail).toEqual({
      id: CATALOG_CONNECTOR_TYPE_ID,
      displayName: 'Catalog only v1.0',
      description: 'Older version',
      icon: 'plugs',
      isTechnicalPreview: true,
      isEarsExperimental: false,
      authTypeIds: ['none'],
      actions: [{ name: 'oldThing', isTool: true, scope: 'read', inputSchema: {} }],
    });
  });

  it('treats an empty specVersion as unpinned', async () => {
    await provider.getSpecDetail(CATALOG_CONNECTOR_TYPE_ID, { specVersion: '' });

    expect(actionsClient.getConnectorSpec).toHaveBeenCalledWith({
      id: CATALOG_CONNECTOR_TYPE_ID,
    });
  });

  it('lists the registry once per provider, however many lookups follow', () => {
    const listTypes = jest.fn(actionsStart.listTypes);
    const countingProvider = createConnectorSpecProvider({ actionsStart: { listTypes } });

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
