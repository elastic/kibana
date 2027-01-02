/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { FleetError } from '../../errors';
import { packagePolicyService } from '../../services';

import {
  findIntegration,
  getCustomAssets,
  getPipelinesFromVars,
  installCustomAsset,
} from './custom_assets';

jest.mock('../../services', () => ({
  packagePolicyService: {
    list: jest.fn(),
  },
}));

const mockPackagePolicyService = packagePolicyService as jest.Mocked<typeof packagePolicyService>;

describe('custom assets', () => {
  const integrations = [
    {
      package_name: 'system',
      package_version: '0.1.0',
      updated_at: new Date().toISOString(),
      install_status: 'installed',
    },
    {
      package_name: 'endpoint',
      package_version: '0.1.0',
      updated_at: new Date().toISOString(),
      install_status: 'installed',
    },
    {
      package_name: 'synthetics',
      package_version: '0.1.0',
      updated_at: new Date().toISOString(),
      install_status: 'installed',
    },
  ];

  describe('findIntegration', () => {
    it('should return system integration', () => {
      const integration = findIntegration('logs-system.auth@custom', integrations);
      expect(integration?.package_name).toEqual('system');
    });

    it('should return endpoint integration', () => {
      const integration = findIntegration('endpoint@custom', integrations);
      expect(integration?.package_name).toEqual('endpoint');
    });

    it('should return synthetics integration', () => {
      const integration = findIntegration('synthetics-tcp@custom', integrations);
      expect(integration?.package_name).toEqual('synthetics');
    });

    it('should return undefined', () => {
      const integration = findIntegration('metrics-other.auth@custom', integrations);
      expect(integration).toBeUndefined();
    });
  });

  describe('getCustomAssets', () => {
    let esClientMock: any;

    beforeEach(() => {
      mockPackagePolicyService.list.mockResolvedValue({
        items: [],
      } as any);
    });

    it('should return custom assets', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [
              {
                name: 'logs-system.auth@custom',
                component_template: {
                  template: {
                    mappings: {
                      properties: {
                        new_field: {
                          type: 'text',
                        },
                      },
                    },
                  },
                },
              },
              {
                name: 'non-fleet@custom',
                component_template: { template: {} },
              },
            ],
          }),
        },
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({
            'logs-system.auth@custom': {
              processors: [
                {
                  user_agent: {
                    field: 'user_agent',
                  },
                },
              ],
            },
            'non-fleet@custom': {
              processors: [],
            },
          }),
        },
      };

      const customAssets = await getCustomAssets(
        esClientMock,
        {} as any,
        integrations,
        new AbortController().signal,
        undefined
      );

      expect(customAssets).toEqual([
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          template: {
            mappings: {
              properties: {
                new_field: {
                  type: 'text',
                },
              },
            },
          },
          type: 'component_template',
        },
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          pipeline: {
            processors: [
              {
                user_agent: {
                  field: 'user_agent',
                },
              },
            ],
          },
          type: 'ingest_pipeline',
        },
      ]);
    });

    it('should set custom assets as deleted', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [],
          }),
        },
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({}),
        },
      };
      const previousSyncIntegrationsData = {
        remote_es_hosts: [],
        integrations: [],
        custom_assets: {
          'component_template:logs-system.auth@custom': {
            is_deleted: false,
            name: 'logs-system.auth@custom',
            package_name: 'system',
            package_version: '0.1.0',
            template: {},
            type: 'component_template',
          },
        },
      };

      const customAssets = await getCustomAssets(
        esClientMock,
        {} as any,
        integrations,
        new AbortController().signal,
        previousSyncIntegrationsData
      );

      expect(customAssets).toEqual([
        {
          is_deleted: true,
          deleted_at: expect.any(String),
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          template: {},
          type: 'component_template',
        },
      ]);
    });

    it('should remove custom assets if deleted earlier than ttl', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [],
          }),
        },
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({}),
        },
      };
      const previousSyncIntegrationsData = {
        remote_es_hosts: [],
        integrations: [],
        custom_assets: {
          'component_template:logs-system.auth@custom': {
            is_deleted: true,
            deleted_at: '2025-03-10T09:34:03.683Z',
            name: 'logs-system.auth@custom',
            package_name: 'system',
            package_version: '0.1.0',
            template: {},
            type: 'component_template',
          },
        },
      };

      const customAssets = await getCustomAssets(
        esClientMock,
        {} as any,
        integrations,
        new AbortController().signal,
        previousSyncIntegrationsData
      );

      expect(customAssets).toEqual([]);
    });
    it('should not mark previously synced assets outside of the @custom convention as deleted', async () => {
      mockPackagePolicyService.list.mockResolvedValue({
        items: [
          {
            package: { name: 'filestream', version: '1.1.0' },
            inputs: [{ streams: [{ vars: { pipeline: { value: 'other-pipeline' } } }] }],
          },
        ],
      } as any);
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [],
          }),
        },
        ingest: {
          getPipeline: jest
            .fn()
            .mockImplementation((request) =>
              Promise.resolve(
                request?.id === 'other-pipeline' ? { 'other-pipeline': { processors: [] } } : {}
              )
            ),
        },
      };
      const previousSyncIntegrationsData = {
        remote_es_hosts: [],
        integrations: [],
        custom_assets: {
          'ingest_pipeline:other-pipeline': {
            is_deleted: false,
            name: 'other-pipeline',
            package_name: 'filestream',
            package_version: '1.1.0',
            pipeline: { processors: [] },
            type: 'ingest_pipeline',
          },
          'ingest_pipeline:another-pipeline': {
            is_deleted: true,
            deleted_at: new Date().toISOString(),
            name: 'another-pipeline',
            package_name: 'filestream',
            package_version: '1.1.0',
            pipeline: { processors: [] },
            type: 'ingest_pipeline',
          },
        },
      };

      const customAssets = await getCustomAssets(
        esClientMock,
        {} as any,
        integrations,
        new AbortController().signal,
        previousSyncIntegrationsData
      );

      expect(customAssets).toEqual([]);
    });

    it('should mark previously synced @custom pipeline from vars as deleted when removed', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [],
          }),
        },
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({}),
        },
      };
      const previousSyncIntegrationsData = {
        remote_es_hosts: [],
        integrations: [],
        custom_assets: {
          'ingest_pipeline:logs-system.auth@custom': {
            is_deleted: false,
            name: 'logs-system.auth@custom',
            package_name: 'system',
            package_version: '0.1.0',
            pipeline: { processors: [] },
            type: 'ingest_pipeline',
          },
        },
      };

      const customAssets = await getCustomAssets(
        esClientMock,
        {} as any,
        integrations,
        new AbortController().signal,
        previousSyncIntegrationsData
      );

      expect(customAssets).toEqual([
        expect.objectContaining({
          name: 'logs-system.auth@custom',
          type: 'ingest_pipeline',
          is_deleted: true,
          deleted_at: expect.any(String),
        }),
      ]);
    });
  });

  describe('getPipelinesFromVars', () => {
    let esClientMock: any;

    beforeEach(() => {
      mockPackagePolicyService.list.mockResolvedValue({
        items: [
          {
            package: {
              name: 'filestream',
              version: '1.1.0',
            },
            inputs: [
              {
                streams: [
                  {
                    vars: {
                      pipeline: {
                        value: 'logs-system.auth@custom',
                      },
                    },
                  },
                  {
                    vars: {
                      pipeline: {
                        value: 'filestream-pipeline1',
                      },
                    },
                  },
                  {
                    vars: {
                      pipeline: {
                        value: 'logs-other.generic@custom',
                      },
                    },
                  },
                ],
              },
            ],
          },
          {
            package: {
              name: 'system',
              version: '1.1.0',
            },
            inputs: [],
          },
          {
            package: {
              name: 'package1',
              version: '1.1.0',
            },
            inputs: [
              {
                streams: [],
              },
            ],
          },
          {
            package: {
              name: 'package2',
              version: '1.1.0',
            },
            inputs: [
              {
                streams: [
                  {
                    vars: {
                      'data_stream.dataset': {
                        value: 'package2.generic',
                        type: 'text',
                      },
                    },
                  },
                ],
              },
            ],
          },
          {
            package: {
              name: 'package3',
              version: '1.1.0',
            },
            inputs: [
              {
                streams: [
                  {
                    vars: {
                      pipeline: {
                        value: 'package3-other',
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      } as any);

      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockImplementation((request) => {
            if (
              [
                'logs-system.auth@custom',
                'filestream-pipeline1',
                'logs-other.generic@custom',
              ].includes(request?.id)
            ) {
              return Promise.resolve({
                [request?.id as string]: {
                  processors: [],
                },
              });
            } else {
              return Promise.resolve({});
            }
          }),
        },
      };
    });

    it('should return @custom pipelines from vars belonging to an installed integration', async () => {
      const pipelines = await getPipelinesFromVars(
        esClientMock,
        {} as any,
        integrations,
        new AbortController().signal
      );

      expect(pipelines).toEqual([
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          pipeline: {
            processors: [],
          },
          type: 'ingest_pipeline',
        },
      ]);
      expect(esClientMock.ingest.getPipeline).toHaveBeenCalledTimes(1);
      expect(esClientMock.ingest.getPipeline).toHaveBeenCalledWith(
        { id: 'logs-system.auth@custom' },
        expect.anything()
      );
    });

    it('should not return pipelines from vars outside of the @custom convention', async () => {
      const pipelines = await getPipelinesFromVars(
        esClientMock,
        {} as any,
        integrations,
        new AbortController().signal
      );

      expect(pipelines.map(({ name }) => name)).not.toContain('filestream-pipeline1');
      expect(pipelines.map(({ name }) => name)).not.toContain('logs-other.generic@custom');
    });
  });

  describe('installCustomAsset', () => {
    let esClientMock: any;

    it('should delete component template if deleted', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [
              {
                name: 'logs-system.auth@custom',
                component_template: {
                  template: {
                    mappings: {
                      properties: {
                        new_field: {
                          type: 'text',
                        },
                      },
                    },
                  },
                },
              },
            ],
          }),
          deleteComponentTemplate: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: true,
          deleted_at: new Date().toISOString(),
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          template: {},
          type: 'component_template',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.cluster.deleteComponentTemplate).toHaveBeenCalledWith(
        {
          name: 'logs-system.auth@custom',
        },
        expect.anything()
      );
    });

    it('should do nothing if component template deleted and not exists', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [],
          }),
          deleteComponentTemplate: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: true,
          deleted_at: new Date().toISOString(),
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          template: {},
          type: 'component_template',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.cluster.deleteComponentTemplate).not.toHaveBeenCalled();
    });

    it('should install component template if not exists', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [],
          }),
          putComponentTemplate: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          template: {
            mappings: {
              properties: {
                new_field: {
                  type: 'text',
                },
              },
            },
          },
          type: 'component_template',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.cluster.putComponentTemplate).toHaveBeenCalledWith(
        {
          name: 'logs-system.auth@custom',
          template: {
            mappings: {
              properties: {
                new_field: {
                  type: 'text',
                },
              },
            },
          },
        },
        expect.anything()
      );
    });

    it('should update component template if changed', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [
              {
                name: 'logs-system.auth@custom',
                component_template: {
                  template: {
                    mappings: {
                      properties: {
                        new_field: {
                          type: 'text',
                        },
                      },
                    },
                  },
                },
              },
            ],
          }),
          putComponentTemplate: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          template: {
            mappings: {
              properties: {
                new_field2: {
                  type: 'text',
                },
              },
            },
          },
          type: 'component_template',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.cluster.putComponentTemplate).toHaveBeenCalledWith(
        {
          name: 'logs-system.auth@custom',
          template: {
            mappings: {
              properties: {
                new_field2: {
                  type: 'text',
                },
              },
            },
          },
        },
        expect.anything()
      );
    });

    it('should not update component template if not changed', async () => {
      esClientMock = {
        cluster: {
          getComponentTemplate: jest.fn().mockResolvedValue({
            component_templates: [
              {
                name: 'logs-system.auth@custom',
                component_template: {
                  template: {
                    mappings: {
                      properties: {
                        new_field: {
                          type: 'text',
                        },
                      },
                    },
                  },
                },
              },
            ],
          }),
          putComponentTemplate: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          template: {
            mappings: {
              properties: {
                new_field: {
                  type: 'text',
                },
              },
            },
          },
          type: 'component_template',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.cluster.putComponentTemplate).not.toHaveBeenCalled();
    });

    // pipeline

    it('should delete ingest pipeline if deleted', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({
            'logs-system.auth@custom': {
              processors: [
                {
                  user_agent: {
                    field: 'user_agent',
                  },
                },
              ],
            },
          }),
          deletePipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: true,
          deleted_at: new Date().toISOString(),
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          processors: [],
          type: 'ingest_pipeline',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.ingest.deletePipeline).toHaveBeenCalledWith(
        {
          id: 'logs-system.auth@custom',
        },
        expect.anything()
      );
    });

    it('should do nothing if ingest pipeline deleted and not exists', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({}),
          deletePipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: true,
          deleted_at: new Date().toISOString(),
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          processors: [],
          type: 'ingest_pipeline',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.ingest.deletePipeline).not.toHaveBeenCalled();
    });

    it('should install ingest pipeline if not exists', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({}),
          putPipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          pipeline: {
            processors: [
              {
                user_agent: {
                  field: 'user_agent',
                },
              },
            ],
            version: 1,
            description: 'description pipeline',
            created_date: '2024-01-01T12:00:00.000Z',
            created_date_millis: 1704110400000,
            modified_date: '2025-01-01T12:00:00.000Z',
            modified_date_millis: 1735732800000,
          },
          type: 'ingest_pipeline',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.ingest.putPipeline).toHaveBeenCalledWith(
        {
          id: 'logs-system.auth@custom',
          processors: [
            {
              user_agent: {
                field: 'user_agent',
              },
            },
          ],
          version: 1,
          description: 'description pipeline',
        },
        expect.anything()
      );
    });

    it('should update ingest pipeline if version changed', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({
            'logs-system.auth@custom': {
              processors: [
                {
                  user_agent: {
                    field: 'user_agent',
                  },
                },
              ],
              version: 1,
            },
          }),
          putPipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          pipeline: {
            processors: [
              {
                user_agent: {
                  field: 'user_agent',
                },
              },
            ],
            version: 2,
          },
          type: 'ingest_pipeline',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.ingest.putPipeline).toHaveBeenCalledWith(
        {
          id: 'logs-system.auth@custom',
          processors: [
            {
              user_agent: {
                field: 'user_agent',
              },
            },
          ],
          version: 2,
        },
        expect.anything()
      );
    });

    it('should update ingest pipeline if changed without version', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({
            'logs-system.auth@custom': {
              processors: [
                {
                  user_agent: {
                    field: 'user_agent',
                  },
                },
              ],
            },
          }),
          putPipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          pipeline: {
            processors: [
              {
                user_agent: {
                  field: 'user_agent2',
                },
              },
            ],
          },
          type: 'ingest_pipeline',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.ingest.putPipeline).toHaveBeenCalledWith(
        {
          id: 'logs-system.auth@custom',
          processors: [
            {
              user_agent: {
                field: 'user_agent2',
              },
            },
          ],
        },
        expect.anything()
      );
    });

    it('should not update ingest pipeline if not changed', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({
            'logs-system.auth@custom': {
              processors: [
                {
                  user_agent: {
                    field: 'user_agent',
                  },
                },
              ],
              version: 1,
            },
          }),
          putPipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          pipeline: {
            processors: [
              {
                user_agent: {
                  field: 'user_agent',
                },
              },
            ],
            version: 1,
          },
          type: 'ingest_pipeline',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.ingest.putPipeline).not.toHaveBeenCalled();
    });

    it('should not update ingest pipeline if not changed except timestamps', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({
            'logs-system.auth@custom': {
              processors: [
                {
                  user_agent: {
                    field: 'user_agent',
                  },
                },
              ],
              created_date_millis: 1762258252589,
            },
          }),
          putPipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await installCustomAsset(
        {
          is_deleted: false,
          name: 'logs-system.auth@custom',
          package_name: 'system',
          package_version: '0.1.0',
          pipeline: {
            processors: [
              {
                user_agent: {
                  field: 'user_agent',
                },
              },
            ],
            created_date_millis: 1762258252588,
          },
          type: 'ingest_pipeline',
        },
        esClientMock,
        new AbortController().signal,
        { debug: jest.fn() } as any
      );

      expect(esClientMock.ingest.putPipeline).not.toHaveBeenCalled();
    });

    it('should not create ingest pipeline if has enrich processor', async () => {
      esClientMock = {
        ingest: {
          getPipeline: jest.fn().mockResolvedValue({}),
          putPipeline: jest.fn().mockResolvedValue({}),
        },
      };

      await expect(
        installCustomAsset(
          {
            is_deleted: false,
            name: 'logs-system.auth@custom',
            package_name: 'system',
            package_version: '0.1.0',
            pipeline: {
              processors: [
                {
                  enrich: {
                    field: 'test_field',
                    policy_name: 'test_enrich_policy',
                    target_field: 'target',
                  },
                },
              ],
              version: 1,
              description: 'description pipeline',
              created_date: '2024-01-01T12:00:00.000Z',
              created_date_millis: 1704110400000,
              modified_date: '2025-01-01T12:00:00.000Z',
              modified_date_millis: 1735732800000,
            },
            type: 'ingest_pipeline',
          },
          esClientMock,
          new AbortController().signal,
          { debug: jest.fn() } as any
        )
      ).rejects.toThrow(
        new FleetError(
          `Syncing ingest pipelines that reference enrich policies is not supported. Please sync manually.`
        )
      );

      expect(esClientMock.ingest.putPipeline).not.toHaveBeenCalled();
    });
  });
});
