/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { LensApiConfigInput } from '@kbn/lens-embeddable-utils';
import Boom from '@hapi/boom';
import { RelatedDashboardsClient } from './related_dashboards_client';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { InvestigateAlertsClient } from './investigate_alerts_client';
import type { AlertData } from './alert_data';
import { OBSERVABILITY_THRESHOLD_RULE_TYPE_ID } from '@kbn/rule-data-utils';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { ReferencedPanelManager } from './referenced_panel_manager';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';

describe('RelatedDashboardsClient', () => {
  const mockGetDashboard = jest.fn();
  const mockScanDashboards = jest.fn();
  let logger: jest.Mocked<Logger>;
  let alertsClient: jest.Mocked<InvestigateAlertsClient>;
  let alertId: string;
  let client: RelatedDashboardsClient;

  let soClientMock: jest.Mocked<SavedObjectsClientContract>;
  const baseMockAlert = {
    getAllRelevantFields: jest.fn().mockReturnValue(['field1', 'field2']),
    getRuleQueryIndex: jest.fn().mockReturnValue('index1'),
    getRuleId: jest.fn().mockReturnValue('rule-id'),
    getRuleTypeId: jest.fn().mockReturnValue(OBSERVABILITY_THRESHOLD_RULE_TYPE_ID),
  } as unknown as AlertData;

  beforeEach(() => {
    mockGetDashboard.mockReset();
    mockScanDashboards.mockReset();
    mockScanDashboards.mockResolvedValue({
      dashboards: [
        { id: 'dashboard1', title: 'Dashboard 1', panels: [] },
        { id: 'dashboard2', title: 'Dashboard 2', panels: [] },
      ],
      total: 2,
    });

    logger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      fatal: jest.fn(),
      trace: jest.fn(),
      log: jest.fn(),
    } as unknown as jest.Mocked<Logger>;

    alertsClient = {
      getAlertById: jest.fn(),
      getRuleById: jest.fn().mockResolvedValue({
        artifacts: {
          dashboards: [],
        },
      }),
    } as unknown as jest.Mocked<InvestigateAlertsClient>;

    alertId = 'test-alert-id';

    soClientMock = savedObjectsClientMock.create();

    client = new RelatedDashboardsClient(
      logger,
      mockGetDashboard,
      mockScanDashboards,
      alertsClient,
      alertId,
      new ReferencedPanelManager(logger, soClientMock)
    );

    jest.clearAllMocks();
  });

  describe('fetchSuggestedDashboards', () => {
    it('should throw error if no alert is found', async () => {
      // @ts-ignore next-line
      alertsClient.getAlertById.mockResolvedValue(null);

      await expect(client.fetchRelatedDashboards()).rejects.toThrow(
        `Alert with id ${alertId} not found. Could not fetch related dashboards.`
      );
    });

    it('should fetch dashboards and return suggested dashboards', async () => {
      alertsClient.getAlertById.mockResolvedValue(baseMockAlert);
      mockScanDashboards.mockResolvedValue({
        dashboards: [],
        total: 0,
      });

      const result = await client.fetchRelatedDashboards();

      expect(result.suggestedDashboards).toEqual([]);
      expect(alertsClient.getAlertById).toHaveBeenCalledWith(alertId);
    });

    it('should sort dashboards by score', async () => {
      const mockAlert = {
        ...baseMockAlert,
        getAllRelevantFields: jest.fn().mockReturnValue(['field1']),
        getRuleQueryIndex: jest.fn().mockReturnValue('index1'),
      } as unknown as AlertData;

      alertsClient.getAlertById.mockResolvedValue(mockAlert);

      // @ts-ignore next-line
      client.setAlert(mockAlert);

      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [
              {
                type: LENS_EMBEDDABLE_TYPE,
                config: {
                  attributes: {
                    references: [
                      { name: 'indexpattern', id: 'index1' },
                      { name: 'irrelevant', id: 'index2' },
                    ],
                    state: {
                      datasourceStates: {
                        formBased: {
                          layers: [{ columns: [{ sourceField: 'field2' }] }],
                        },
                      },
                    },
                    type: LENS_EMBEDDABLE_TYPE,
                  },
                },
              },
            ],
          },
          {
            id: 'dashboard2',
            title: 'Dashboard 2',
            panels: [
              {
                type: LENS_EMBEDDABLE_TYPE,
                config: {
                  attributes: {
                    references: [
                      { name: 'indexpattern', id: 'index1' },
                      { name: 'irrelevant', id: 'index2' },
                    ],
                    state: {
                      datasourceStates: {
                        formBased: {
                          layers: [{ columns: [{ sourceField: 'field1' }] }],
                        },
                      },
                    },
                    type: LENS_EMBEDDABLE_TYPE,
                  },
                },
              },
            ],
          },
        ],
        total: 2,
      });

      const result = await client.fetchRelatedDashboards();

      expect(result.suggestedDashboards).toEqual([
        {
          id: 'dashboard1',
          matchedBy: { index: ['index1'] },
          score: 0.5,
          title: 'Dashboard 1',
        },
        {
          id: 'dashboard2',
          matchedBy: { fields: ['field1'], index: ['index1'] },
          score: 0.5,
          title: 'Dashboard 2',
        },
      ]);
    });

    it('should return only the top 10 results', async () => {
      const mockAlert = {
        ...baseMockAlert,
        getAllRelevantFields: jest.fn().mockReturnValue(['field1']),
        getRuleQueryIndex: jest.fn().mockReturnValue('index1'),
      } as unknown as AlertData;

      alertsClient.getAlertById.mockResolvedValue(mockAlert);

      mockScanDashboards.mockResolvedValue({
        dashboards: Array.from({ length: 20 }, (_, i) => ({
          id: `dashboard${i + 1}`,
          title: `Dashboard ${i + 1}`,
          panels: [
            {
              type: LENS_EMBEDDABLE_TYPE,
              config: {
                attributes: {
                  references: [
                    { name: 'indexpattern', id: 'index1' },
                    { name: 'irrelevant', id: 'index2' },
                  ],
                  state: {
                    datasourceStates: {
                      formBased: { layers: [{ columns: [{ sourceField: 'field1' }] }] },
                    },
                  },
                  type: LENS_EMBEDDABLE_TYPE,
                },
              },
            },
          ],
        })),
        total: 20,
      });

      const { suggestedDashboards } = await client.fetchRelatedDashboards();

      expect(suggestedDashboards).toHaveLength(10);
    });

    it('should deduplicate dashboards found by field and index', async () => {
      const mockAlert = {
        ...baseMockAlert,
        getAllRelevantFields: jest.fn().mockReturnValue(['field1']),
        getRuleQueryIndex: jest.fn().mockReturnValue('index1'),
      } as unknown as AlertData;

      alertsClient.getAlertById.mockResolvedValue(mockAlert);

      // @ts-ignore next-line
      client.setAlert(mockAlert);

      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [
              {
                type: LENS_EMBEDDABLE_TYPE,
                uid: '123',
                config: {
                  attributes: {
                    references: [{ name: 'indexpattern', id: 'index1' }], // matches by index which is handled by getDashboardsByIndex
                    state: {
                      datasourceStates: {
                        formBased: { layers: [{ columns: [{ sourceField: 'field1' }] }] }, // matches by field which is handled by getDashboardsByField
                      },
                    },
                    type: LENS_EMBEDDABLE_TYPE,
                  },
                },
              },
            ],
          },
        ],
        total: 1,
      });

      const { suggestedDashboards } = await client.fetchRelatedDashboards();

      expect(suggestedDashboards).toHaveLength(1);
      // should return only one dashboard even though it was found by both internal methods
      // should mark the relevant panel as matching by index and field
      expect(suggestedDashboards).toEqual([
        {
          id: 'dashboard1',
          matchedBy: { fields: ['field1'], index: ['index1'] },
          score: 0.5,
          title: 'Dashboard 1',
        },
      ]);
    });

    it.each([
      {
        format: 'API metric',
        config: {
          type: 'metric',
          data_source: { type: 'data_view_reference', ref_id: 'index1' },
          metrics: [{ type: 'primary', operation: 'sum', field: 'field1' }],
        } satisfies LensApiConfigInput,
      },
      {
        format: 'API layered chart',
        config: {
          type: 'xy',
          layers: [
            {
              type: 'bar',
              data_source: { type: 'data_view_spec', index_pattern: 'index1' },
              x: { operation: 'terms', fields: ['field1'] },
              y: [{ operation: 'count' }],
            },
          ],
        } satisfies LensApiConfigInput,
      },
      {
        format: 'legacy',
        config: {
          attributes: {
            references: [{ name: 'indexpattern', id: 'index1' }],
            state: {
              datasourceStates: {
                formBased: {
                  layers: { layer: { columns: { metric: { sourceField: 'field1' } } } },
                },
              },
            },
          },
        },
      },
    ])('matches a by-value $format Lens panel without a library lookup', async ({ config }) => {
      alertsClient.getAlertById.mockResolvedValue(baseMockAlert);
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [{ id: 'panel1', type: LENS_EMBEDDABLE_TYPE, config }],
            references: [],
          },
        ],
        total: 1,
      });

      const { suggestedDashboards } = await client.fetchRelatedDashboards();

      expect(suggestedDashboards).toMatchObject([
        { id: 'dashboard1', matchedBy: { index: ['index1'], fields: ['field1'] } },
      ]);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(soClientMock.bulkGet).not.toHaveBeenCalled();
    });

    it('matches a valid Lens panel alongside malformed API layers and dimensions', async () => {
      alertsClient.getAlertById.mockResolvedValue(baseMockAlert);
      const otherSource = { type: 'data_view_reference', ref_id: 'other' };
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [
              {
                id: 'broken-chart',
                type: LENS_EMBEDDABLE_TYPE,
                config: {
                  type: 'xy',
                  layers: [null, { type: 'bar', data_source: otherSource, y: [null, 'bad'] }],
                },
              },
              {
                id: 'broken-metric',
                type: LENS_EMBEDDABLE_TYPE,
                config: { type: 'metric', data_source: otherSource, metrics: [null, 42] },
              },
              {
                id: 'valid-metric',
                type: LENS_EMBEDDABLE_TYPE,
                config: {
                  type: 'metric',
                  data_source: { type: 'data_view_reference', ref_id: 'index1' },
                  metrics: [{ type: 'primary', operation: 'sum', field: 'field1' }],
                } satisfies LensApiConfigInput,
              },
            ],
            references: [],
          },
        ],
        total: 1,
      });

      const { suggestedDashboards } = await client.fetchRelatedDashboards();

      expect(suggestedDashboards).toMatchObject([
        { id: 'dashboard1', matchedBy: { index: ['index1'], fields: ['field1'] } },
      ]);
      expect(soClientMock.bulkGet).not.toHaveBeenCalled();
    });

    it('ignores fields used only for Lens annotation labels', async () => {
      alertsClient.getAlertById.mockResolvedValue(baseMockAlert);
      const config = {
        type: 'xy',
        layers: [
          {
            type: 'bar',
            data_source: { type: 'data_view_reference', ref_id: 'other' },
            y: [{ operation: 'count' }],
          },
          {
            type: 'annotations',
            events: [
              {
                type: 'query',
                query: { language: 'kql', expression: 'error: true' },
                time_field: '@timestamp',
                text: { visible: true, field: 'field1' },
              },
            ],
          },
        ],
      } satisfies LensApiConfigInput;
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [{ id: 'panel1', type: LENS_EMBEDDABLE_TYPE, config }],
            references: [],
          },
        ],
        total: 1,
      });

      const { suggestedDashboards } = await client.fetchRelatedDashboards();

      expect(suggestedDashboards).toEqual([]);
      expect(soClientMock.bulkGet).not.toHaveBeenCalled();
    });

    const esqlSource = { type: 'esql', query: 'FROM logs-* | KEEP value, field1' } as const;

    it.each([
      {
        dimension: 'formula metric',
        config: {
          type: 'metric',
          data_source: { type: 'data_view_reference', ref_id: 'other' },
          metrics: [{ type: 'primary', operation: 'formula', formula: 'sum(field1)' }],
        } satisfies LensApiConfigInput,
      },
      {
        dimension: 'custom ranking metric',
        config: {
          type: 'data_table',
          data_source: { type: 'data_view_reference', ref_id: 'other' },
          rows: [
            {
              operation: 'terms',
              fields: ['host.name'],
              rank_by: { type: 'custom', operation: 'average', field: 'field1', direction: 'desc' },
            },
          ],
        } satisfies LensApiConfigInput,
      },
      {
        dimension: 'ES|QL table row',
        config: {
          type: 'data_table',
          data_source: esqlSource,
          rows: [{ column: 'field1' }],
        } satisfies LensApiConfigInput,
      },
      ...(['min', 'max', 'goal'] as const).map((limit) => ({
        dimension: `ES|QL gauge ${limit}`,
        config: {
          type: 'gauge',
          data_source: esqlSource,
          metric: { column: 'value', [limit]: { column: 'field1' } },
        } satisfies LensApiConfigInput,
      })),
      {
        dimension: 'ES|QL metric bar maximum',
        config: {
          type: 'metric',
          data_source: esqlSource,
          metrics: [
            {
              type: 'primary',
              column: 'value',
              background_chart: { type: 'bar', max_value: { column: 'field1' } },
            },
          ],
        } satisfies LensApiConfigInput,
      },
      {
        dimension: 'nested metric bar maximum operation',
        config: {
          type: 'metric',
          data_source: { type: 'data_view_reference', ref_id: 'other' },
          metrics: [
            {
              type: 'primary',
              operation: 'count',
              background_chart: {
                type: 'bar',
                max_value: { operation: 'differences', of: { operation: 'sum', field: 'field1' } },
              },
            },
          ],
        } satisfies LensApiConfigInput,
      },
    ])('matches a by-value panel by its $dimension alone', async ({ config }) => {
      alertsClient.getAlertById.mockResolvedValue(baseMockAlert);
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [{ id: 'panel1', type: LENS_EMBEDDABLE_TYPE, config }],
            references: [],
          },
        ],
        total: 1,
      });

      const { suggestedDashboards } = await client.fetchRelatedDashboards();

      expect(suggestedDashboards).toHaveLength(1);
      expect(suggestedDashboards[0].matchedBy).toEqual({ fields: ['field1'] });
      expect(soClientMock.bulkGet).not.toHaveBeenCalled();
    });

    it('matches API table columns alongside a referenced Lens panel', async () => {
      alertsClient.getAlertById.mockResolvedValue(baseMockAlert);
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [
              {
                id: 'table',
                type: LENS_EMBEDDABLE_TYPE,
                config: {
                  type: 'data_table',
                  data_source: { type: 'data_view_reference', ref_id: 'other' },
                  metrics: [{ operation: 'count' }],
                  rows: [{ operation: 'terms', fields: ['field2'] }],
                } satisfies LensApiConfigInput,
              },
              { id: 'library', type: LENS_EMBEDDABLE_TYPE, config: {} },
            ],
            references: [{ name: 'library', type: 'lens', id: 'saved' }],
          },
        ],
        total: 1,
      });
      soClientMock.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'saved',
            type: 'lens',
            attributes: { title: 'Library panel' },
            references: [{ name: 'indexpattern', type: 'index-pattern', id: 'index1' }],
          },
        ],
      });

      const { suggestedDashboards } = await client.fetchRelatedDashboards();

      expect(suggestedDashboards).toMatchObject([
        { id: 'dashboard1', matchedBy: { index: ['index1'], fields: ['field2'] } },
      ]);
      expect(soClientMock.bulkGet).toHaveBeenCalledWith([{ id: 'saved', type: 'lens' }]);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('should not fetch suggested dashboards when the rule type id is not supported', async () => {
      const mockAlert = {
        ...baseMockAlert,
        getRuleTypeId: jest.fn().mockReturnValue('unsupported-type-id'),
      } as unknown as AlertData;
      alertsClient.getAlertById.mockResolvedValue(mockAlert);

      const result = await client.fetchRelatedDashboards();

      expect(result.suggestedDashboards).toEqual([]);
      expect(mockAlert.getRuleTypeId).toHaveBeenCalled();
      expect(mockAlert.getAllRelevantFields).not.toHaveBeenCalled();
    });
  });

  describe('fetchDashboards', () => {
    it('should fetch dashboards and populate dashboardsById', async () => {
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          { id: 'dashboard1', title: 'Dashboard 1', panels: [] },
          { id: 'dashboard2', title: 'Dashboard 2', panels: [] },
        ],
        total: 2,
      });

      // @ts-ignore next-line
      await client.fetchDashboards({ page: 1, perPage: 2 });

      expect(mockScanDashboards).toHaveBeenCalledWith(1, 2);
      expect(client.dashboardsById.size).toBe(2);
    });

    it('should fetch referenced panels when fetching dashboards', async () => {
      const PANEL_SO_ID = 'panelSOId';
      const PANEL_EMBEDDABLE_TYPE = LENS_EMBEDDABLE_TYPE;
      const PANEL_SO_TYPE = 'lens'; // saved object content type for Lens
      const PANEL_UID = 'panelUid';
      const PANEL_SO_ATTRIBUTES = { title: 'Panel 1' };
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [{ config: {}, id: PANEL_UID, type: PANEL_EMBEDDABLE_TYPE }],
            references: [{ name: PANEL_UID, type: PANEL_SO_TYPE, id: PANEL_SO_ID }],
          },
        ],
        total: 1,
      });

      soClientMock.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          { attributes: PANEL_SO_ATTRIBUTES, type: PANEL_SO_TYPE, id: PANEL_SO_ID, references: [] },
        ],
      });

      // @ts-ignore next-line
      await client.fetchDashboards({ page: 1 });
      expect(soClientMock.bulkGet).toHaveBeenCalledWith([{ id: PANEL_SO_ID, type: PANEL_SO_TYPE }]);
      // @ts-ignore next-line
      expect(client.referencedPanelManager.getByUid(PANEL_UID)).toStrictEqual({
        ...PANEL_SO_ATTRIBUTES,
        references: [],
      });
    });

    it('should not refetch a referenced panel if it was fetched before', async () => {
      const PANEL_SO_ID = 'panelSOId';
      const PANEL_EMBEDDABLE_TYPE = LENS_EMBEDDABLE_TYPE;
      const PANEL_SO_TYPE = 'lens'; // saved object content type for Lens
      const PANEL_UID = 'panelUid';
      const OTHER_PANEL_UID = 'otherPanelUid';
      const PANEL_SO_ATTRIBUTES = { title: 'Panel 1' };
      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [
              { config: {}, id: PANEL_UID, type: PANEL_EMBEDDABLE_TYPE },
              { config: {}, id: OTHER_PANEL_UID, type: PANEL_EMBEDDABLE_TYPE },
            ],
            references: [
              { name: PANEL_UID, type: PANEL_SO_TYPE, id: PANEL_SO_ID },
              { name: OTHER_PANEL_UID, type: PANEL_SO_TYPE, id: PANEL_SO_ID },
            ],
          },
        ],
        total: 1,
      });

      soClientMock.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          { attributes: PANEL_SO_ATTRIBUTES, type: PANEL_SO_TYPE, id: PANEL_SO_ID, references: [] },
        ],
      });

      // @ts-ignore next-line
      await client.fetchDashboards({ page: 1 });
      expect(soClientMock.bulkGet).toHaveBeenCalledTimes(1);
      // @ts-ignore next-line
      expect(client.referencedPanelManager.panelUidToId.get(OTHER_PANEL_UID)).toBe(PANEL_SO_ID);
      // @ts-ignore next-line
      expect(client.referencedPanelManager.panelUidToId.get(PANEL_UID)).toBe(PANEL_SO_ID);
    });
  });

  describe('getDashboardsByIndex', () => {
    it('should return dashboards matching the given index', () => {
      client.dashboardsById.set('dashboard1', {
        id: 'dashboard1',

        title: 'Dashboard 1',
        panels: [
          {
            type: LENS_EMBEDDABLE_TYPE,
            config: {
              attributes: {
                type: LENS_EMBEDDABLE_TYPE,
                references: [
                  { name: 'indexpattern', id: 'index2' },
                  { name: 'irrelevant', id: 'index1' },
                ],
              },
            },
          },
        ],
      } as any);

      // @ts-ignore next-line
      const resultWithoutMatch = client.getDashboardsByIndex('index1');
      expect(resultWithoutMatch.dashboards).toEqual([]);

      // @ts-ignore next-line
      const resultWithMatch = client.getDashboardsByIndex('index2');
      expect(resultWithMatch.dashboards).toHaveLength(1);
      expect(resultWithMatch.dashboards[0].id).toBe('dashboard1');
      expect(resultWithMatch.dashboards[0].matchedBy).toEqual({
        index: ['index2'],
      });
    });

    it('should return an empty set when lens attributes are not available', () => {
      client.dashboardsById.set('dashboard1', {
        id: 'dashboard1',

        title: 'Dashboard 1',
        panels: [
          {
            type: LENS_EMBEDDABLE_TYPE,
            config: {
              attributes: null, // Lens attributes are not available
            },
          },
        ],
      } as any);

      // @ts-ignore next-line
      const result = client.getDashboardsByIndex('index1');
      expect(result.dashboards).toEqual([]);
    });

    it('should get attributes from referencedPanelManager when config.attributes is missing', () => {
      const PANEL_UID = '123';
      const INDEX_ID = 'index1';

      // dashboard panel without attributes
      client.dashboardsById.set('dashboardWithMissingAttributes', {
        id: 'dashboardWithMissingAttributes',

        title: 'Dashboard missing attributes',
        panels: [
          {
            type: LENS_EMBEDDABLE_TYPE,
            id: PANEL_UID,
            config: {},
          },
        ],
      } as any);

      // populate fallback map with references for the panelUid
      // @ts-ignore private field access for testing only
      client.referencedPanelManager.panelUidToId.set(PANEL_UID, INDEX_ID);
      // @ts-ignore private field access for testing only
      client.referencedPanelManager.panelsById.set(INDEX_ID, {
        references: [{ name: 'indexpattern', id: INDEX_ID, type: 'type' }],
      });

      // @ts-ignore private method access for testing only
      const { dashboards } = client.getDashboardsByIndex(INDEX_ID);

      expect(dashboards).toHaveLength(1);
      expect(dashboards[0]).toMatchObject({ id: 'dashboardWithMissingAttributes' });
    });
  });

  describe('getPanelsByField', () => {
    it('should return an empty set when lens attributes are not available', () => {
      client.dashboardsById.set('dashboard1', {
        id: 'dashboard1',

        title: 'Dashboard 1',
        panels: [
          {
            type: LENS_EMBEDDABLE_TYPE,
            config: {
              attributes: null, // Lens attributes are not available
            },
          },
        ],
      } as any);

      // @ts-ignore next-line
      const result = client.getDashboardsByField(['field1']);
      expect(result.dashboards).toEqual([]);
    });

    it('should get attributes from referencedPanelManager when config.attributes is missing', () => {
      const PANEL_UID = '456';
      const FIELD_NAME = 'field1';

      client.dashboardsById.set('dashboardMissingState', {
        id: 'dashboardMissingState',
        title: 'Dashboard missing state',
        panels: [
          {
            type: LENS_EMBEDDABLE_TYPE,
            id: PANEL_UID,
            config: {},
          },
        ],
      } as any);

      // @ts-ignore private field access for testing only
      client.referencedPanelManager.panelUidToId.set(PANEL_UID, 'id');
      // @ts-ignore private field access for testing only
      client.referencedPanelManager.panelsById.set('id', {
        state: {
          datasourceStates: {
            formBased: {
              layers: {
                layer1: {
                  columns: {
                    col1: {
                      sourceField: FIELD_NAME,
                    },
                  },
                },
              },
            },
          },
        } as any,
      });

      // @ts-ignore private method access for testing only
      const { dashboards } = client.getDashboardsByField([FIELD_NAME]);

      expect(dashboards).toHaveLength(1);
      expect(dashboards[0]).toMatchObject({ id: 'dashboardMissingState' });
    });
  });

  describe('getScore', () => {
    it('should calculate the relevance score for a dashboard', () => {
      const mockAlert = {
        ...baseMockAlert,
        getAllRelevantFields: jest.fn().mockReturnValue(['field1', 'field2']),
        getRuleQueryIndex: jest.fn().mockReturnValue('index1'),
      } as unknown as AlertData;

      // @ts-ignore next-line
      client.setAlert(mockAlert);

      const dashboard = {
        matchedBy: { fields: ['field1'], index: ['index1'] },
      } as any;

      // @ts-ignore next-line
      const score = client.getScore(dashboard);

      expect(score).toBeCloseTo(2 / 3);

      const dashboard2 = {
        matchedBy: { fields: ['field1', 'field2'], index: ['index1'] },
      } as any;

      // @ts-ignore next-line
      const score2 = client.getScore(dashboard2);

      expect(score2).toBe(1);
    });
  });

  describe('Linked Dashboards', () => {
    describe('getLinkedDashboards', () => {
      it('should throw an error if no alert is set', async () => {
        // @ts-ignore next-line
        client.setAlert(null);

        // @ts-ignore next-line
        await expect(client.getLinkedDashboards()).rejects.toThrow(
          `Alert with id ${alertId} not found. Could not fetch related dashboards.`
        );
      });

      it('should return an empty array if no rule ID is found', async () => {
        const mockAlert = {
          ...baseMockAlert,
          getRuleId: jest.fn().mockReturnValue(null),
        } as unknown as AlertData;

        // @ts-ignore next-line
        client.setAlert(mockAlert);

        // @ts-ignore next-line
        await expect(client.getLinkedDashboards()).rejects.toThrow(
          `Alert with id ${alertId} does not have a rule ID. Could not fetch linked dashboards.`
        );
      });

      it('should return an empty array if no rule is found', async () => {
        const mockAlert = {
          getRuleId: jest.fn().mockReturnValue('rule-id'),
        } as unknown as AlertData;

        // @ts-ignore next-line
        client.setAlert(mockAlert);
        alertsClient.getRuleById = jest.fn().mockResolvedValue(null);

        // @ts-ignore next-line
        await expect(client.getLinkedDashboards()).rejects.toThrow(
          `Rule with id rule-id not found. Could not fetch linked dashboards for alert with id ${alertId}.`
        );
      });

      it('should return linked dashboards based on rule artifacts', async () => {
        const mockAlert = {
          getRuleId: jest.fn().mockReturnValue('rule-id'),
        } as unknown as AlertData;

        // @ts-ignore next-line
        client.setAlert(mockAlert);

        alertsClient.getRuleById = jest.fn().mockResolvedValue({
          artifacts: {
            dashboards: [{ id: 'dashboard1' }, { id: 'dashboard2' }],
          },
        });

        mockGetDashboard
          .mockResolvedValueOnce({
            id: 'dashboard1',
            data: {
              title: 'Dashboard 1',
            },
          })
          .mockResolvedValueOnce({
            id: 'dashboard2',
            data: {
              title: 'Dashboard 2',
            },
          });

        // @ts-ignore next-line
        const result = await client.getLinkedDashboards();

        expect(result).toEqual([
          { id: 'dashboard1', title: 'Dashboard 1', matchedBy: { linked: true } },
          { id: 'dashboard2', title: 'Dashboard 2', matchedBy: { linked: true } },
        ]);
      });

      it('should handle linked dashboards not found gracefully', async () => {
        const mockAlert = {
          getRuleId: jest.fn().mockReturnValue('rule-id'),
        } as unknown as AlertData;

        // @ts-ignore next-line
        client.setAlert(mockAlert);

        alertsClient.getRuleById = jest.fn().mockResolvedValue({
          artifacts: {
            dashboards: [{ id: 'dashboard1' }, { id: 'dashboard2' }],
          },
        });

        mockGetDashboard
          .mockResolvedValueOnce({
            id: 'dashboard1',
            data: {
              title: 'Dashboard 1',
            },
          })
          .mockRejectedValueOnce(new Boom.Boom('Dashboard not found', { statusCode: 404 }));

        // @ts-ignore next-line
        const result = await client.getLinkedDashboards();

        expect(result).toEqual([
          { id: 'dashboard1', title: 'Dashboard 1', matchedBy: { linked: true } },
        ]);
        expect(logger.warn).toHaveBeenCalledWith(
          'Linked dashboard with id dashboard2 not found. Skipping.'
        );
      });
    });

    describe('getLinkedDashboardsByIds', () => {
      it('should return linked dashboards by IDs', async () => {
        mockGetDashboard
          .mockResolvedValueOnce({
            id: 'dashboard1',
            data: {
              title: 'Dashboard 1',
            },
          })
          .mockResolvedValueOnce({
            id: 'dashboard2',
            data: {
              title: 'Dashboard 2',
            },
          });
        // @ts-ignore next-line
        const result = await client.getLinkedDashboardsByIds(['dashboard1', 'dashboard2']);

        expect(result).toEqual([
          { id: 'dashboard1', title: 'Dashboard 1', matchedBy: { linked: true } },
          { id: 'dashboard2', title: 'Dashboard 2', matchedBy: { linked: true } },
        ]);
        expect(mockGetDashboard).toHaveBeenCalledTimes(2);
        expect(mockGetDashboard).toHaveBeenCalledWith('dashboard1');
        expect(mockGetDashboard).toHaveBeenCalledWith('dashboard2');
      });

      it('should handle empty IDs array gracefully', async () => {
        // @ts-ignore next-line
        const result = await client.getLinkedDashboardsByIds([]);

        expect(result).toEqual([]);
        expect(mockGetDashboard).not.toHaveBeenCalled();
      });

      it('should handle errors when fetching dashboards', async () => {
        mockGetDashboard.mockRejectedValue(
          new Boom.Boom('Dashboard fetch failed', { statusCode: 500 })
        );

        // @ts-ignore next-line
        await expect(client.getLinkedDashboardsByIds(['dashboard1'])).rejects.toThrow(
          'Dashboard fetch failed'
        );
      });
    });
  });

  describe('deduplicateDashboards', () => {
    it('should deduplicate suggested and linked dashboards', async () => {
      const mockAlert = {
        ...baseMockAlert,
        getAllRelevantFields: jest.fn().mockReturnValue(['field1']),
        getRuleQueryIndex: jest.fn().mockReturnValue('index1'),
      } as unknown as AlertData;

      alertsClient.getAlertById.mockResolvedValue(mockAlert);
      // @ts-ignore next-line
      alertsClient.getRuleById.mockResolvedValue({
        artifacts: {
          dashboards: [{ id: 'dashboard2' }],
        },
      });

      mockGetDashboard.mockResolvedValueOnce({
        id: 'dashboard2',
        data: {
          title: 'Dashboard 2',
        },
      });

      mockScanDashboards.mockResolvedValue({
        dashboards: [
          {
            id: 'dashboard1',
            title: 'Dashboard 1',
            panels: [
              {
                type: LENS_EMBEDDABLE_TYPE,
                uid: '123',
                config: {
                  attributes: {
                    references: [{ name: 'indexpattern', id: 'index1' }], // matches by index which is handled by getDashboardsByIndex
                    state: {
                      datasourceStates: {
                        formBased: { layers: [{ columns: [{ sourceField: 'field1' }] }] }, // matches by field which is handled by getDashboardsByField
                      },
                    },
                    type: LENS_EMBEDDABLE_TYPE,
                  },
                },
              },
            ],
          },
          {
            id: 'dashboard2',
            title: 'Dashboard 2',
            panels: [
              {
                type: LENS_EMBEDDABLE_TYPE,
                uid: '123',
                config: {
                  attributes: {
                    references: [{ name: 'indexpattern', id: 'index1' }],
                    state: {
                      datasourceStates: {
                        formBased: { layers: [{ columns: [{ sourceField: 'field2' }] }] },
                      },
                    },
                    type: LENS_EMBEDDABLE_TYPE,
                  },
                },
              },
            ],
          },
        ],
        total: 1,
      });

      const { suggestedDashboards, linkedDashboards } = await client.fetchRelatedDashboards();
      expect(linkedDashboards).toHaveLength(1);
      expect(linkedDashboards).toEqual([
        {
          id: 'dashboard2',
          title: 'Dashboard 2',
          matchedBy: { linked: true },
        },
      ]);

      expect(suggestedDashboards).toHaveLength(1);
      // should return only one dashboard even though it was found by both internal methods
      // should mark the relevant panel as matching by index and field
      expect(suggestedDashboards).toEqual([
        {
          id: 'dashboard1',
          matchedBy: { fields: ['field1'], index: ['index1'] },
          score: 0.5,
          title: 'Dashboard 1',
        },
      ]);
    });
  });
});
