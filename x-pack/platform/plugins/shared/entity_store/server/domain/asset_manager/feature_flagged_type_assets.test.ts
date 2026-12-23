/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { ElasticsearchClient } from '@kbn/core/server';
import {
  installFeatureFlaggedTypeAssets,
  uninstallFeatureFlaggedTypeAssets,
} from './install_assets';
import {
  getComponentTemplateName,
  getEntityDefinitionComponentTemplate,
} from './component_templates';
import { getLatestIndexMappingProperties } from './latest_index_mappings';
import { getEntityDefinition } from '../../../common/domain/definitions/registry';
import { resolveEntityStoreWriteTargets } from './resolve_entity_store_indices';

jest.mock('../../infra/elasticsearch');
jest.mock('./resolve_entity_store_indices');

const { putComponentTemplate, deleteComponentTemplate } = jest.requireMock(
  '../../infra/elasticsearch'
) as { putComponentTemplate: jest.Mock; deleteComponentTemplate: jest.Mock };

const mockResolveWriteTargets = resolveEntityStoreWriteTargets as jest.MockedFunction<
  typeof resolveEntityStoreWriteTargets
>;

const namespace = 'default';
const latestIndex = '.entities.v2.latest.default';
const aiAgentProperties = getEntityDefinitionComponentTemplate(
  getEntityDefinition('ai_agent', namespace),
  namespace
).template.mappings.properties;

describe('feature-flagged type assets', () => {
  let putMapping: jest.Mock;
  let esClient: ElasticsearchClient;

  beforeEach(() => {
    jest.clearAllMocks();
    putComponentTemplate.mockResolvedValue(undefined);
    deleteComponentTemplate.mockResolvedValue(undefined);
    mockResolveWriteTargets.mockResolvedValue({ latestIndex } as Awaited<
      ReturnType<typeof resolveEntityStoreWriteTargets>
    >);
    putMapping = jest.fn().mockResolvedValue({});
    esClient = { indices: { putMapping } } as unknown as ElasticsearchClient;
  });

  describe('installFeatureFlaggedTypeAssets', () => {
    it('does nothing when no feature-flagged type is installed', async () => {
      await installFeatureFlaggedTypeAssets({
        esClient,
        logger: loggerMock.create(),
        namespace,
        entityTypes: [],
      });

      expect(putComponentTemplate).not.toHaveBeenCalled();
      expect(putMapping).not.toHaveBeenCalled();
      expect(mockResolveWriteTargets).not.toHaveBeenCalled();
    });

    it("puts the type's component template and maps its fields on the latest index", async () => {
      await installFeatureFlaggedTypeAssets({
        esClient,
        logger: loggerMock.create(),
        namespace,
        entityTypes: ['ai_agent'],
      });

      expect(putComponentTemplate).toHaveBeenCalledWith(
        esClient,
        expect.objectContaining({ name: getComponentTemplateName('ai_agent', namespace) })
      );
      expect(putMapping).toHaveBeenCalledWith({
        index: latestIndex,
        properties: aiAgentProperties,
      });
    });
  });

  describe('uninstallFeatureFlaggedTypeAssets', () => {
    it("deletes the type's component template", async () => {
      await uninstallFeatureFlaggedTypeAssets({
        esClient,
        logger: loggerMock.create(),
        namespace,
        entityTypes: ['ai_agent'],
      });

      expect(deleteComponentTemplate).toHaveBeenCalledWith(
        esClient,
        getComponentTemplateName('ai_agent', namespace)
      );
    });
  });
});

describe('ai_agent mappings against the shared latest index', () => {
  const sharedProperties = getLatestIndexMappingProperties(namespace);

  it('are not part of the mappings every deployment gets, so existing indices are not migrated', () => {
    expect(sharedProperties).not.toHaveProperty(['process.ai_agent.name']);
    expect(sharedProperties).not.toHaveProperty(['process.ai_agent.email']);
  });

  it('add the agent fields', () => {
    expect(aiAgentProperties).toMatchObject({
      'process.ai_agent.name': { type: 'keyword' },
      'process.ai_agent.email': { type: 'keyword' },
    });
  });

  it('map every field they share with the built-in types the same way, so putMapping cannot conflict', () => {
    const conflicts = Object.entries(aiAgentProperties ?? {}).filter(
      ([field, mapping]) =>
        field in sharedProperties &&
        JSON.stringify(sharedProperties[field]) !== JSON.stringify(mapping)
    );

    expect(conflicts).toEqual([]);
  });
});
