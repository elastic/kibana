/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import type {
  ContentClient,
  ContentManagementPublicStart,
} from '@kbn/content-management-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import type { EventAnnotationConfig } from '@kbn/event-annotation-common';
import { getEventAnnotationService } from './service';
import type { EventAnnotationServiceType } from '@kbn/event-annotation-components';
import type { EventAnnotationGroupSavedObjectAttributes } from '../../common';
import type { EventAnnotationGroupSavedObject } from '../../common/content_management';

const annotationGroupResolveMocks = {
  nonExistingGroup: {
    attributes: {} as EventAnnotationGroupSavedObjectAttributes,
    references: [],
    id: 'nonExistingGroup',
    error: {
      error: 'Saved object not found',
      statusCode: 404,
      message: 'Not found',
    },
  } as unknown as EventAnnotationGroupSavedObject,
  noAnnotations: {
    attributes: {
      title: 'groupTitle',
      description: '',
      tags: [],
      ignoreGlobalFilters: false,
      annotations: [],
      dataViewSpec: null,
    },
    type: 'event-annotation-group',
    references: [
      {
        id: 'ipid',
        name: 'ipid',
        type: 'index-pattern',
      },
      {
        id: 'some-tag',
        name: 'some-tag',
        type: 'tag',
      },
    ],
  } as unknown as EventAnnotationGroupSavedObject,
  multiAnnotations: {
    attributes: {
      title: 'groupTitle',
    },
    id: 'multiAnnotations',
    type: 'event-annotation-group',
    references: [
      {
        id: 'ipid',
        name: 'ipid',
        type: 'index-pattern',
      },
    ],
  } as unknown as EventAnnotationGroupSavedObject,
  withAdHocDataView: {
    attributes: {
      title: 'groupTitle',
      dataViewSpec: {
        id: 'my-id',
      },
    } as Partial<EventAnnotationGroupSavedObjectAttributes>,
    id: 'multiAnnotations',
    type: 'event-annotation-group',
    references: [],
  } as unknown as EventAnnotationGroupSavedObject,
};

const annotationResolveMocks: EventAnnotationConfig[] = [
  {
    id: 'annotation1',
    type: 'manual',
    key: { type: 'point_in_time', timestamp: '2022-03-18T08:25:00.000Z' },
    label: 'Event',
    icon: 'triangle',
    color: 'red',
    lineStyle: 'dashed',
    lineWidth: 3,
  },
  {
    id: 'ann2',
    label: 'Query based event',
    icon: 'triangle',
    color: 'red',
    type: 'query',
    timeField: 'timestamp',
    key: {
      type: 'point_in_time',
    },
    lineStyle: 'dashed',
    lineWidth: 3,
    filter: { type: 'kibana_query', query: '', language: 'kuery' },
  },
];

const contentClient = {
  get: jest.fn(),
  search: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
} as unknown as ContentClient;

let core: CoreStart;

describe('Event Annotation Service', () => {
  let eventAnnotationService: EventAnnotationServiceType;

  beforeEach(() => {
    core = coreMock.createStart();
    (contentClient.create as jest.Mock).mockImplementation(() => {
      return { item: annotationGroupResolveMocks.multiAnnotations };
    });
    (contentClient.get as jest.Mock).mockImplementation(({ contentTypeId, id }) => {
      const typedId = id as keyof typeof annotationGroupResolveMocks;
      return { item: annotationGroupResolveMocks[typedId] };
    });
    (contentClient.search as jest.Mock).mockResolvedValue({
      pagination: { total: 10 },
      hits: Object.values(annotationGroupResolveMocks),
    });
    (contentClient.delete as jest.Mock).mockResolvedValue({});
    eventAnnotationService = getEventAnnotationService(core, {
      client: contentClient,
    } as ContentManagementPublicStart);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('toFetchExpression', () => {
    it('does not load a data view for manual or ES|QL annotation groups', () => {
      const [expression] = eventAnnotationService.toFetchExpression({
        interval: '1h',
        groups: [
          {
            indexPatternId: 'unused-data-view',
            ignoreGlobalFilters: false,
            annotations: [
              annotationResolveMocks[0],
              {
                id: 'deployments',
                type: 'esql',
                query: { esql: 'FROM deployments | KEEP time' },
                timeColumn: 'time',
                key: { type: 'point_in_time' },
                label: 'Deployments',
              },
            ],
          },
        ],
      });
      expect(expression.chain[1].arguments.groups).toEqual([
        expect.objectContaining({
          chain: [
            expect.objectContaining({
              function: 'event_annotation_group',
              arguments: expect.objectContaining({ dataView: [] }),
            }),
          ],
        }),
      ]);
    });

    it('keeps data-view loading for DSL query annotations', () => {
      const [expression] = eventAnnotationService.toFetchExpression({
        interval: '1h',
        groups: [
          {
            indexPatternId: 'data-view',
            ignoreGlobalFilters: false,
            annotations: [annotationResolveMocks[1]],
          },
        ],
      });
      expect(expression.chain[1].arguments.groups).toEqual([
        expect.objectContaining({
          chain: [
            expect.objectContaining({
              arguments: expect.objectContaining({
                dataView: [
                  {
                    type: 'expression',
                    chain: [
                      {
                        type: 'function',
                        function: 'indexPatternLoad',
                        arguments: { id: ['data-view'], includeFields: [false] },
                      },
                    ],
                  },
                ],
              }),
            }),
          ],
        }),
      ]);
    });
  });

  describe('toExpression', () => {
    it('should work for an empty list', () => {
      expect(eventAnnotationService.toExpression([])).toEqual([]);
    });

    it('serializes ES|QL annotations with result bindings and point appearance', () => {
      expect(
        eventAnnotationService.toExpression([
          {
            id: 'deployments',
            type: 'esql',
            query: { esql: 'FROM deployments | KEEP time, version' },
            timeColumn: 'time',
            textColumn: 'version',
            extraColumns: ['version'],
            key: { type: 'point_in_time' },
            label: 'Deployments',
            lineStyle: 'dashed',
            lineWidth: 3,
            textVisibility: true,
          },
        ])
      ).toEqual([
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'esql_event_annotation',
              arguments: {
                id: ['deployments'],
                query: ['FROM deployments | KEEP time, version'],
                timeField: [],
                timeColumn: ['time'],
                endTimeColumn: [],
                textColumn: ['version'],
                extraColumns: ['version'],
                label: ['Deployments'],
                color: ['auto'],
                isHidden: [false],
                lineStyle: ['dashed'],
                lineWidth: [3],
                icon: ['triangle'],
                textVisibility: [true],
              },
            },
          ],
        },
      ]);
    });

    it('serializes ES|QL range annotations without point-only styling', () => {
      const [expression] = eventAnnotationService.toExpression([
        {
          id: 'maintenance',
          type: 'esql',
          query: { esql: 'FROM maintenance | KEEP start, end' },
          timeColumn: 'start',
          endTimeColumn: 'end',
          key: { type: 'range' },
          label: 'Maintenance',
          outside: true,
        },
      ]);
      expect(expression.chain[0].arguments).toEqual({
        id: ['maintenance'],
        query: ['FROM maintenance | KEEP start, end'],
        timeField: [],
        timeColumn: ['start'],
        endTimeColumn: ['end'],
        textColumn: [],
        extraColumns: [],
        label: ['Maintenance'],
        color: ['auto'],
        isHidden: [false],
        outside: [true],
      });
    });

    it('should process manual point annotations', () => {
      expect(
        eventAnnotationService.toExpression([
          {
            id: 'myEvent',
            type: 'manual',
            key: {
              type: 'point_in_time',
              timestamp: '2022',
            },
            label: 'Hello',
          },
        ])
      ).toEqual([
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'manual_point_event_annotation',
              arguments: {
                id: ['myEvent'],
                isHidden: [false],
                time: ['2022'],
                label: ['Hello'],
                color: ['auto'],
                lineWidth: [1],
                lineStyle: ['solid'],
                icon: ['triangle'],
                textVisibility: [false],
              },
            },
          ],
        },
      ]);
    });
    it('should process manual range annotations', () => {
      expect(
        eventAnnotationService.toExpression([
          {
            id: 'myEvent',
            type: 'manual',
            key: {
              type: 'range',
              timestamp: '2021',
              endTimestamp: '2022',
            },
            label: 'Hello',
          },
        ])
      ).toEqual([
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'manual_range_event_annotation',
              arguments: {
                id: ['myEvent'],
                isHidden: [false],
                time: ['2021'],
                endTime: ['2022'],
                label: ['Hello'],
                color: ['auto'],
                outside: [false],
              },
            },
          ],
        },
      ]);
    });
    it('should process query based annotations', () => {
      expect(
        eventAnnotationService.toExpression([
          {
            id: 'myEvent',
            type: 'query',
            timeField: '@timestamp',
            key: {
              type: 'point_in_time',
            },
            label: 'Hello',
            filter: { type: 'kibana_query', query: '', language: 'kuery' },
          },
        ])
      ).toEqual([
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'query_point_event_annotation',
              arguments: {
                id: ['myEvent'],
                isHidden: [false],
                timeField: ['@timestamp'],
                label: ['Hello'],
                color: ['auto'],
                lineWidth: [1],
                lineStyle: ['solid'],
                icon: ['triangle'],
                textVisibility: [false],
                textField: [],
                filter: [
                  {
                    chain: [
                      {
                        arguments: {
                          q: [''],
                        },
                        function: 'kql',
                        type: 'function',
                      },
                    ],
                    type: 'expression',
                  },
                ],
                extraFields: [],
              },
            },
          ],
        },
      ]);
    });
    it('should preserve explicit annotation colors', () => {
      expect(
        eventAnnotationService.toExpression([
          {
            id: 'myEvent',
            type: 'manual',
            key: {
              type: 'point_in_time',
              timestamp: '2022',
            },
            label: 'Hello',
            color: '#123456',
          },
        ])
      ).toEqual([
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'manual_point_event_annotation',
              arguments: {
                id: ['myEvent'],
                isHidden: [false],
                time: ['2022'],
                label: ['Hello'],
                color: ['#123456'],
                lineWidth: [1],
                lineStyle: ['solid'],
                icon: ['triangle'],
                textVisibility: [false],
              },
            },
          ],
        },
      ]);
    });
    it('should process mixed annotations', () => {
      expect(
        eventAnnotationService.toExpression([
          {
            id: 'myEvent',
            type: 'manual',
            key: {
              type: 'point_in_time',
              timestamp: '2022',
            },
            label: 'Hello',
          },
          {
            id: 'myRangeEvent',
            type: 'manual',
            key: {
              type: 'range',
              timestamp: '2021',
              endTimestamp: '2022',
            },
            label: 'Hello Range',
          },
          {
            id: 'myEvent',
            type: 'query',
            timeField: '@timestamp',
            key: {
              type: 'point_in_time',
            },
            label: 'Hello',
            filter: { type: 'kibana_query', query: '', language: 'kuery' },
          },
        ])
      ).toEqual([
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'manual_point_event_annotation',
              arguments: {
                id: ['myEvent'],
                isHidden: [false],
                time: ['2022'],
                label: ['Hello'],
                color: ['auto'],
                lineWidth: [1],
                lineStyle: ['solid'],
                icon: ['triangle'],
                textVisibility: [false],
              },
            },
          ],
        },
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'manual_range_event_annotation',
              arguments: {
                id: ['myRangeEvent'],
                isHidden: [false],
                time: ['2021'],
                endTime: ['2022'],
                label: ['Hello Range'],
                color: ['auto'],
                outside: [false],
              },
            },
          ],
        },
        {
          type: 'expression',
          chain: [
            {
              type: 'function',
              function: 'query_point_event_annotation',
              arguments: {
                id: ['myEvent'],
                isHidden: [false],
                timeField: ['@timestamp'],
                label: ['Hello'],
                color: ['auto'],
                lineWidth: [1],
                lineStyle: ['solid'],
                icon: ['triangle'],
                textVisibility: [false],
                textField: [],
                filter: [
                  {
                    chain: [
                      {
                        arguments: {
                          q: [''],
                        },
                        function: 'kql',
                        type: 'function',
                      },
                    ],
                    type: 'expression',
                  },
                ],
                extraFields: [],
              },
            },
          ],
        },
      ]);
    });
    it.each`
      textVisibility | textField    | expected
      ${'true'}      | ${''}        | ${''}
      ${'false'}     | ${''}        | ${''}
      ${'true'}      | ${'myField'} | ${'myField'}
      ${'false'}     | ${''}        | ${''}
    `(
      "should handle correctly textVisibility when set to '$textVisibility' and textField to '$textField'",
      ({ textVisibility, textField, expected }) => {
        expect(
          eventAnnotationService.toExpression([
            {
              id: 'myEvent',
              type: 'query',
              timeField: '@timestamp',
              key: {
                type: 'point_in_time',
              },
              label: 'Hello',
              filter: { type: 'kibana_query', query: '', language: 'kuery' },
              textVisibility,
              textField,
            },
          ])
        ).toEqual([
          {
            type: 'expression',
            chain: [
              {
                type: 'function',
                function: 'query_point_event_annotation',
                arguments: {
                  id: ['myEvent'],
                  isHidden: [false],
                  timeField: ['@timestamp'],
                  label: ['Hello'],
                  color: ['auto'],
                  lineWidth: [1],
                  lineStyle: ['solid'],
                  icon: ['triangle'],
                  textVisibility: [textVisibility],
                  textField: expected ? [expected] : [],
                  filter: [
                    {
                      chain: [
                        {
                          arguments: {
                            q: [''],
                          },
                          function: 'kql',
                          type: 'function',
                        },
                      ],
                      type: 'expression',
                    },
                  ],
                  extraFields: [],
                },
              },
            ],
          },
        ]);
      }
    );
  });
  describe('loadAnnotationGroup', () => {
    it('should throw error when loading group doesnt exist', async () => {
      expect(() => eventAnnotationService.loadAnnotationGroup('nonExistingGroup')).rejects
        .toMatchInlineSnapshot(`
        Object {
          "error": "Saved object not found",
          "message": "Not found",
          "statusCode": 404,
        }
      `);
    });
    it('should properly load an annotation group with no annotation', async () => {
      expect(await eventAnnotationService.loadAnnotationGroup('noAnnotations'))
        .toMatchInlineSnapshot(`
        Object {
          "annotations": Array [],
          "dataViewSpec": undefined,
          "description": "",
          "ignoreGlobalFilters": false,
          "indexPatternId": "ipid",
          "tags": Array [
            "some-tag",
          ],
          "title": "groupTitle",
        }
      `);
    });
    it('should properly load an annotation group with a multiple annotation', async () => {
      expect(
        await eventAnnotationService.loadAnnotationGroup('multiAnnotations')
      ).toMatchSnapshot();
    });
    it('populates id if group has ad-hoc data view', async () => {
      const group = await eventAnnotationService.loadAnnotationGroup('withAdHocDataView');

      expect(group.indexPatternId).toBe(group.dataViewSpec?.id);
    });
  });
  describe('findAnnotationGroupContent', () => {
    it('should retrieve saved objects and format them', async () => {
      const searchTerm = 'my search';

      const content = await eventAnnotationService.findAnnotationGroupContent(searchTerm, 20, [
        '1234',
      ]);

      expect(content).toMatchSnapshot();

      expect((contentClient.search as jest.Mock).mock.calls).toMatchInlineSnapshot(`
        Array [
          Array [
            Object {
              "contentTypeId": "event-annotation-group",
              "query": Object {
                "limit": 20,
                "tags": Object {
                  "excluded": undefined,
                  "included": Array [
                    "1234",
                  ],
                },
                "text": "my search*",
              },
            },
          ],
        ]
      `);
    });
  });
  describe('deleteAnnotationGroups', () => {
    it('deletes annotation group along with annotations that reference them', async () => {
      await eventAnnotationService.deleteAnnotationGroups(['id1', 'id2']);
      expect(contentClient.delete).toHaveBeenCalledWith({
        id: 'id1',
        contentTypeId: 'event-annotation-group',
      });
      expect(contentClient.delete).toHaveBeenCalledWith({
        id: 'id2',
        contentTypeId: 'event-annotation-group',
      });
    });
  });
  describe('createAnnotationGroup', () => {
    it('creates annotation group along with annotations', async () => {
      await eventAnnotationService.createAnnotationGroup({
        title: 'newGroupTitle',
        description: 'my description',
        tags: ['tag1', 'tag2', 'tag3'],
        indexPatternId: 'ipid',
        ignoreGlobalFilters: false,
        annotations: annotationResolveMocks,
      });
      expect(contentClient.create).toHaveBeenCalledWith({
        contentTypeId: 'event-annotation-group',
        data: {
          title: 'newGroupTitle',
          description: 'my description',
          ignoreGlobalFilters: false,
          dataViewSpec: null,
          annotations: annotationResolveMocks,
        },
        options: {
          references: [
            {
              id: 'ipid',
              name: 'event-annotation-group_dataView-ref-ipid',
              type: 'index-pattern',
            },
            {
              id: 'tag1',
              name: 'tag1',
              type: 'tag',
            },
            {
              id: 'tag2',
              name: 'tag2',
              type: 'tag',
            },
            {
              id: 'tag3',
              name: 'tag3',
              type: 'tag',
            },
          ],
        },
      });
    });

    it('creates a group of ES|QL annotations with no data view', async () => {
      const esqlAnnotation = {
        id: 'esql-annotation',
        type: 'esql' as const,
        key: { type: 'point_in_time' as const },
        label: 'Deployments',
        color: '#ff0000',
        query: { esql: 'FROM deployments | KEEP @timestamp' },
        timeColumn: '@timestamp',
      };
      await eventAnnotationService.createAnnotationGroup({
        title: 'ES|QL group',
        description: '',
        tags: [],
        ignoreGlobalFilters: true,
        annotations: [esqlAnnotation],
      });
      expect(contentClient.create).toHaveBeenCalledWith({
        contentTypeId: 'event-annotation-group',
        data: {
          title: 'ES|QL group',
          description: '',
          ignoreGlobalFilters: true,
          dataViewSpec: null,
          annotations: [esqlAnnotation],
        },
        options: { references: [] },
      });
    });

    it('persists auto for annotation colors when no custom color is set', async () => {
      await eventAnnotationService.createAnnotationGroup({
        title: 'newGroupTitle',
        description: 'my description',
        tags: [],
        indexPatternId: 'ipid',
        ignoreGlobalFilters: false,
        annotations: [
          {
            id: 'annotation1',
            type: 'manual',
            key: { type: 'point_in_time', timestamp: '2022-03-18T08:25:00.000Z' },
            label: 'Event',
          },
        ],
      });

      expect(contentClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            annotations: [
              expect.objectContaining({
                color: 'auto',
              }),
            ],
          }),
        })
      );
    });
  });
  describe('updateAnnotationGroup', () => {
    it('updates annotation group attributes', async () => {
      await eventAnnotationService.updateAnnotationGroup(
        {
          title: 'newTitle',
          description: '',
          tags: [],
          indexPatternId: 'newId',
          annotations: [],
          ignoreGlobalFilters: false,
        },
        'multiAnnotations'
      );
      expect(contentClient.update).toHaveBeenCalledWith({
        contentTypeId: 'event-annotation-group',
        id: 'multiAnnotations',
        data: {
          title: 'newTitle',
          description: '',
          annotations: [],
          dataViewSpec: null,
          ignoreGlobalFilters: false,
        } as EventAnnotationGroupSavedObjectAttributes,
        options: {
          references: [
            {
              id: 'newId',
              name: 'event-annotation-group_dataView-ref-newId',
              type: 'index-pattern',
            },
          ],
        },
      });
    });

    it('persists auto for updated annotation colors when no custom color is set', async () => {
      await eventAnnotationService.updateAnnotationGroup(
        {
          title: 'newTitle',
          description: '',
          tags: [],
          indexPatternId: 'newId',
          ignoreGlobalFilters: false,
          annotations: [
            {
              id: 'annotation1',
              type: 'manual',
              key: { type: 'point_in_time', timestamp: '2022-03-18T08:25:00.000Z' },
              label: 'Event',
            },
          ],
        },
        'multiAnnotations'
      );

      expect(contentClient.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            annotations: [
              expect.objectContaining({
                color: 'auto',
              }),
            ],
          }),
        })
      );
    });
  });
});
