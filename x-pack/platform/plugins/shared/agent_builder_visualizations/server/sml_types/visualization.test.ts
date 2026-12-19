/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { SmlListItem } from '@kbn/agent-builder-sml-plugin/server';
import { VISUALIZATION_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import { visualizationSmlType } from './visualization';

jest.mock('@kbn/lens-embeddable-utils', () => ({
  LensConfigBuilder: jest.fn().mockImplementation(() => ({
    toAPIFormat: jest.fn().mockReturnValue({ type: 'xy', layers: [] }),
  })),
}));

const mockSavedObjectsClient = {
  createPointInTimeFinder: jest.fn(),
  find: jest.fn(),
  get: jest.fn(),
  resolve: jest.fn(),
};

const createContext = () => ({
  savedObjectsClient: mockSavedObjectsClient,
  logger: loggingSystemMock.createLogger(),
});

async function collectPages(iterable: AsyncIterable<SmlListItem[]>): Promise<SmlListItem[]> {
  const items: SmlListItem[] = [];
  for await (const page of iterable) {
    items.push(...page);
  }
  return items;
}

describe('visualizationSmlType', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('id', () => {
    it('equals VISUALIZATION_KI_TYPE', () => {
      expect(visualizationSmlType.id).toBe(VISUALIZATION_KI_TYPE);
    });
  });

  describe('list and getSmlEntry', () => {
    it('list and index nothing, so the crawler sweeps earlier entries', async () => {
      const context = createContext() as never;

      expect(await collectPages(visualizationSmlType.list(context))).toEqual([]);
      expect(await visualizationSmlType.getSmlEntry('viz-1', context)).toBeUndefined();
      expect(mockSavedObjectsClient.createPointInTimeFinder).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.get).not.toHaveBeenCalled();
    });
  });

  describe('getPermissions', () => {
    it('returns the ai_index:visualization/read action (via the kibanaPermissions helper)', () => {
      const permissions = visualizationSmlType.getPermissions!('viz-1', createContext() as never);
      expect(permissions).toEqual({
        kibana: { privileges: { name: ['ai_index:visualization/read'] } },
      });
    });
  });

  describe('toAttachment', () => {
    it('calls resolve with lens and item.origin_id', async () => {
      const savedObject = {
        id: 'viz-1',
        type: 'lens',
        attributes: {
          title: 'My Visualization',
          description: 'A test viz',
          visualizationType: 'lnsXY',
          state: {
            datasourceStates: {
              textBased: {
                layers: {
                  layer1: { query: { esql: 'FROM test' } },
                },
              },
            },
          },
        },
        references: [],
        updated_at: '2024-01-01T00:00:00Z',
        namespaces: ['default'],
      };
      mockSavedObjectsClient.resolve.mockResolvedValue({
        saved_object: savedObject,
        outcome: 'exactMatch',
      });

      await visualizationSmlType.toAttachment!(
        { references: [{ uri: 'lens://viz-1', relation: 'derived_from' }] } as never,
        createContext() as never
      );

      expect(mockSavedObjectsClient.resolve).toHaveBeenCalledWith('lens', 'viz-1');
    });

    it('returns visualization attachment with correct shape', async () => {
      const savedObject = {
        id: 'viz-1',
        type: 'lens',
        attributes: {
          title: 'My Visualization',
          description: 'A test viz',
          visualizationType: 'lnsXY',
          state: {
            datasourceStates: {
              textBased: {
                layers: {
                  layer1: { query: { esql: 'FROM test' } },
                },
              },
            },
          },
        },
        references: [],
        updated_at: '2024-01-01T00:00:00Z',
        namespaces: ['default'],
      };
      mockSavedObjectsClient.resolve.mockResolvedValue({
        saved_object: savedObject,
        outcome: 'exactMatch',
      });

      const result = await visualizationSmlType.toAttachment!(
        { references: [{ uri: 'lens://viz-1', relation: 'derived_from' }] } as never,
        createContext() as never
      );

      expect(result).toEqual({
        type: 'visualization',
        data: {
          query: 'My Visualization',
          visualization: { type: 'xy', layers: [] },
          chart_type: 'xy',
          esql: 'FROM test',
        },
      });
    });

    it('omits chart_type when the Lens API type is outside the supported vocabulary', async () => {
      const { LensConfigBuilder } = jest.requireMock('@kbn/lens-embeddable-utils');
      (LensConfigBuilder as jest.Mock).mockImplementation(() => ({
        // A raw Lens `visualizationType` (not the API vocabulary) must not leak
        // through as chart_type.
        toAPIFormat: jest.fn().mockReturnValue({ type: 'lnsXY', layers: [] }),
      }));

      mockSavedObjectsClient.resolve.mockResolvedValue({
        saved_object: {
          id: 'viz-1',
          type: 'lens',
          attributes: { title: 'My Visualization' },
          references: [],
        },
        outcome: 'exactMatch',
      });

      const result = await visualizationSmlType.toAttachment!(
        { references: [{ uri: 'lens://viz-1', relation: 'derived_from' }] } as never,
        createContext() as never
      );

      expect((result!.data as Record<string, unknown>).chart_type).toBeUndefined();
    });

    it('returns undefined when resolve result has error', async () => {
      mockSavedObjectsClient.resolve.mockResolvedValue({
        saved_object: {
          id: 'viz-1',
          type: 'lens',
          error: { message: 'Not found' },
        },
        outcome: 'exactMatch',
      });

      const result = await visualizationSmlType.toAttachment!(
        { references: [{ uri: 'lens://viz-1', relation: 'derived_from' }] } as never,
        createContext() as never
      );

      expect(result).toBeUndefined();
    });

    it('propagates errors from resolve to the caller', async () => {
      mockSavedObjectsClient.resolve.mockRejectedValue(new Error('Connection failed'));

      await expect(
        visualizationSmlType.toAttachment!(
          { references: [{ uri: 'lens://viz-1', relation: 'derived_from' }] } as never,
          createContext() as never
        )
      ).rejects.toThrow('Connection failed');
    });

    it('uses LensConfigBuilder to convert attributes', async () => {
      const { LensConfigBuilder } = jest.requireMock('@kbn/lens-embeddable-utils');
      const toAPIFormatMock = jest.fn().mockReturnValue({
        type: 'pie',
        layers: [{ id: 'layer1' }],
      });
      (LensConfigBuilder as jest.Mock).mockImplementation(() => ({
        toAPIFormat: toAPIFormatMock,
      }));

      const savedObject = {
        id: 'viz-1',
        type: 'lens',
        attributes: {
          title: 'Pie Chart',
          visualizationType: 'lnsPie',
        },
        references: [],
        updated_at: '2024-01-01T00:00:00Z',
        namespaces: ['default'],
      };
      mockSavedObjectsClient.resolve.mockResolvedValue({
        saved_object: savedObject,
        outcome: 'exactMatch',
      });

      const result = await visualizationSmlType.toAttachment!(
        { references: [{ uri: 'lens://viz-1', relation: 'derived_from' }] } as never,
        createContext() as never
      );

      expect(LensConfigBuilder).toHaveBeenCalled();
      expect(toAPIFormatMock).toHaveBeenCalled();
      const data = result!.data as Record<string, unknown>;
      expect(data.visualization).toEqual({
        type: 'pie',
        layers: [{ id: 'layer1' }],
      });
      expect(data.chart_type).toBe('pie');
    });
  });

  describe('searchByTitle', () => {
    const search = (title: string) =>
      visualizationSmlType.searchByTitle!({ title, size: 5 }, createContext() as never);

    beforeEach(() => {
      mockSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [
          { id: 'vis-1', attributes: { title: 'CPU over time' } },
          { id: 'vis-2', attributes: {} },
        ],
      });
    });

    it('searches the title by prefix and maps the results', async () => {
      expect(await search('cpu')).toEqual([
        { originId: 'vis-1', title: 'CPU over time' },
        { originId: 'vis-2', title: 'vis-2' },
      ]);
      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith({
        type: 'lens',
        fields: ['title'],
        perPage: 5,
        sort: [{ field: 'updated_at', order: 'desc' }],
        search: 'cpu*',
        searchFields: ['title'],
        defaultSearchOperator: 'AND',
      });
    });
  });
});
