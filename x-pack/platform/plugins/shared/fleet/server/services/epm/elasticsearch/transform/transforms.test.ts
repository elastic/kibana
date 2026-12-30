/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';

import { savedObjectsClientMock, httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';

import { getInstallation, getInstallationObject } from '../../packages';
import type { Installation } from '../../../../types';
import { ElasticsearchAssetType } from '../../../../types';
import { appContextService } from '../../../app_context';

import { PACKAGES_SAVED_OBJECT_TYPE } from '../../../../constants';

import { getESAssetMetadata } from '../meta';

import { createArchiveIteratorFromMap } from '../../archive/archive_iterator';
import { createAppContextStartContractMock } from '../../../../mocks';
import type { InstallSource, PackageInstallContext } from '../../../../../common/types';
import { FleetUnauthorizedError } from '../../../../errors';

import { agentPolicyService } from '../../../agent_policy';

import { installTransforms } from './install';

const isPackageUsingRemoteElasticsearchOutputMock = jest
  .spyOn(agentPolicyService, 'isPackageUsingRemoteElasticsearchOutput')
  .mockResolvedValue(false);

jest.mock('../../packages/get', () => {
  return { getInstallation: jest.fn(), getInstallationObject: jest.fn() };
});

const meta = getESAssetMetadata({ packageName: 'endpoint' });

describe('test transform install', () => {
  let esClient: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;
  let savedObjectsClient: jest.Mocked<SavedObjectsClientContract>;
  // Tracks the "persisted" epm-packages SO attributes that savedObjectsClient.get/.update mocks
  // read from and write to below, so repeated get/update cycles within a test see each other's
  // writes the same way they would against a real saved objects index. Tests seed this with
  // `currentAttributes = { installed_es: previousInstallation.installed_es }` before calling
  // installTransforms.
  let currentAttributes: Partial<Installation> = {};

  const mockRequest = httpServerMock.createKibanaRequest();
  const getYamlTestData = (
    autoStart: boolean | undefined = undefined,
    transformVersion: string = '0.1.0'
  ) => {
    const start =
      autoStart === undefined
        ? ''
        : `
start: ${autoStart}`;
    return {
      MANIFEST:
        `destination_index_template:
  settings:
    index:
      codec: best_compression
      refresh_interval: 5s
      number_of_shards: 1
      number_of_routing_shards: 30
      hidden: true
  mappings:
    dynamic: false
    _meta: {}
    dynamic_templates:
      - strings_as_keyword:
          match_mapping_type: string
          mapping:
            ignore_above: 1024
            type: keyword
    date_detection: false` + start,
      TRANSFORM: `source:
  index:
    - metrics-endpoint.metadata_current_default*
    - ".fleet-agents*"
dest:
  index: ".metrics-endpoint.metadata_united_default"
frequency: 1s
sync:
  time:
    delay: 4s
    field: updated_at
pivot:
  aggs:
    united:
      scripted_metric:
        init_script: state.docs = []
        map_script: state.docs.add(new HashMap(params['_source']))
        combine_script: return state.docs
        reduce_script: def ret = new HashMap(); for (s in states) { for (d in s) { if (d.containsKey('Endpoint')) { ret.endpoint = d } else { ret.agent = d } }} return ret
  group_by:
    agent.id:
      terms:
        field: agent.id
description: Merges latest endpoint and Agent metadata documents.
_meta:
  fleet_transform_version: ${transformVersion}
  managed: true`,
      FIELDS: `- name: '@timestamp'
  type: date
- name: updated_at
  type: alias
  path: event.ingested
- external: ecs
  name: ecs.version
- external: ecs
  name: message`,
      BEATS_FIELDS: `- name: input.type
  type: keyword
  description: Type of Filebeat input.
- name: log.flags
  type: keyword
  description: Flags for the log file.
- name: log.offset
  type: long
  description: Offset of the entry in the log file.
- name: log.file.path
  type: keyword
  description: Path to the log file.`,
      AGENT_FIELDS: `- name: instance.name
  level: extended
  type: keyword
  ignore_above: 1024
  description: Instance name of the host machine.
- name: machine.type
  level: extended
  type: keyword
  ignore_above: 1024
  description: Machine type of the host machine.
  example: t2.medium`,
    };
  };
  const getExpectedData = (transformVersion: string) => {
    return {
      TRANSFORM: {
        transform_id: `logs-endpoint.metadata_current-default-${transformVersion}`,
        defer_validation: true,
        description: 'Merges latest endpoint and Agent metadata documents.',
        dest: {
          index: '.metrics-endpoint.metadata_united_default',
          aliases: [],
        },
        frequency: '1s',
        pivot: {
          aggs: {
            united: {
              scripted_metric: {
                combine_script: 'return state.docs',
                init_script: 'state.docs = []',
                map_script: "state.docs.add(new HashMap(params['_source']))",
                reduce_script:
                  "def ret = new HashMap(); for (s in states) { for (d in s) { if (d.containsKey('Endpoint')) { ret.endpoint = d } else { ret.agent = d } }} return ret",
              },
            },
          },
          group_by: {
            'agent.id': {
              terms: {
                field: 'agent.id',
              },
            },
          },
        },
        source: {
          index: ['metrics-endpoint.metadata_current_default*', '.fleet-agents*'],
        },
        sync: {
          time: {
            delay: '4s',
            field: 'updated_at',
          },
        },
        _meta: { fleet_transform_version: transformVersion, ...meta, run_as_kibana_system: true },
      },
    };
  };

  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());
    esClient = elasticsearchClientMock.createClusterClient().asInternalUser;
    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockReset();
    (getInstallationObject as jest.MockedFunction<typeof getInstallationObject>).mockReset();
    savedObjectsClient = savedObjectsClientMock.create();
    currentAttributes = {};
    savedObjectsClient.get.mockImplementation(
      async () =>
        ({
          type: PACKAGES_SAVED_OBJECT_TYPE,
          id: 'endpoint',
          attributes: currentAttributes,
          references: [],
        }) as any
    );
    savedObjectsClient.update.mockImplementation(async (type, id, attributes) => {
      currentAttributes = { ...currentAttributes, ...(attributes as Partial<Installation>) };
      return {
        type: PACKAGES_SAVED_OBJECT_TYPE,
        id: 'endpoint',
        attributes,
        references: [],
      };
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test('can install new versions and removes older version when fleet_transform_version increased', async () => {
    // Old fleet_transform_version is 0.1.0, fleet_transform_version to be installed is 0.1.0
    const sourceData = getYamlTestData(undefined, '0.2.0');
    const expectedData = getExpectedData('0.2.0');

    const previousInstallation: Installation = {
      installed_es: [
        {
          id: 'metrics-endpoint.policy-0.16.0-dev.0',
          type: ElasticsearchAssetType.ingestPipeline,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    const currentInstallation: Installation = {
      installed_es: [
        {
          id: 'metrics-endpoint.policy-0.16.0-dev.0',
          type: ElasticsearchAssetType.ingestPipeline,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.2.0',
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.2.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;
    (getInstallation as jest.MockedFunction<typeof getInstallation>)
      .mockReturnValueOnce(Promise.resolve(previousInstallation))
      .mockReturnValueOnce(Promise.resolve(currentInstallation));
    currentAttributes = { installed_es: previousInstallation.installed_es };

    // Mock transform from old version
    esClient.transform.getTransform.mockResponseOnce({
      count: 1,
      transforms: [
        // @ts-expect-error incomplete data
        {
          dest: {
            index: 'mock-old-destination-index',
          },
        },
      ],
    });

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: {
          name: 'endpoint',
          version: '0.16.0-dev.0',
        },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/beats.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/agent.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/beats.yml',
              Buffer.from(sourceData.BEATS_FIELDS),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/agent.yml',
              Buffer.from(sourceData.AGENT_FIELDS),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
              Buffer.from(sourceData.FIELDS),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              Buffer.from(sourceData.MANIFEST),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              Buffer.from(sourceData.TRANSFORM),
            ],
          ])
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    // Stop and delete previously installed transforms
    expect(esClient.transform.stopTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'logs-endpoint.metadata_current-default-0.1.0',
          force: true,
        },
        { ignore: [404] },
      ],
    ]);
    expect(esClient.transform.deleteTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'logs-endpoint.metadata_current-default-0.1.0',
          force: true,
          delete_dest_index: false,
        },
        { ignore: [404] },
      ],
    ]);

    // Destination index should not be deleted when transform is deleted
    expect(esClient.transport.request.mock.calls).toEqual([]);

    // Create a @package component template and an empty @custom component template
    expect(esClient.cluster.putComponentTemplate.mock.calls).toEqual([
      [
        {
          name: 'logs-endpoint.metadata_current-template@package',
          body: {
            template: {
              settings: {
                index: {
                  codec: 'best_compression',
                  refresh_interval: '5s',
                  number_of_shards: 1,
                  number_of_routing_shards: 30,
                  hidden: true,
                  mapping: { total_fields: { limit: 1000 } },
                },
              },
              mappings: {
                properties: {
                  input: { properties: { type: { type: 'keyword', ignore_above: 1024 } } },
                  log: {
                    properties: {
                      flags: { type: 'keyword', ignore_above: 1024 },
                      offset: { type: 'long' },
                      file: { properties: { path: { type: 'keyword', ignore_above: 1024 } } },
                    },
                  },
                  instance: { properties: { name: { type: 'keyword', ignore_above: 1024 } } },
                  machine: { properties: { type: { type: 'keyword', ignore_above: 1024 } } },
                  '@timestamp': { ignore_malformed: false, type: 'date' },
                  ecs: { properties: { version: { type: 'keyword', ignore_above: 1024 } } },
                  message: { type: 'keyword', ignore_above: 1024 },
                },
                dynamic_templates: [
                  {
                    strings_as_keyword: {
                      match_mapping_type: 'string',
                      mapping: { ignore_above: 1024, type: 'keyword' },
                    },
                  },
                ],
                dynamic: false,
                _meta: {},
                date_detection: false,
              },
            },
            _meta: { managed_by: 'fleet', managed: true, package: { name: 'endpoint' } },
          },
          create: false,
        },
        { ignore: [404] },
      ],
    ]);

    // Index template composed of the two component templates created
    // with index pattern matching the destination index
    expect(esClient.indices.putIndexTemplate.mock.calls).toEqual([
      [
        {
          _meta: meta,
          composed_of: [
            'logs-endpoint.metadata_current-template@package',
            'endpoint@custom',
            'logs-endpoint.metadata_current-template@custom',
            'ecs@mappings',
          ],
          index_patterns: ['.metrics-endpoint.metadata_united_default'],
          priority: 250,
          template: {
            mappings: undefined,
            settings: {
              index: {
                mapping: {
                  ignore_malformed: true,
                },
              },
            },
          },
          ignore_missing_component_templates: [
            'endpoint@custom',
            'logs-endpoint.metadata_current-template@custom',
          ],
          name: 'logs-endpoint.metadata_current-template',
        },
        { ignore: [404] },
      ],
    ]);

    // Destination index is not created before transform is created
    expect(esClient.indices.create.mock.calls).toEqual([]);

    expect(esClient.transform.putTransform.mock.calls).toEqual([
      [expectedData.TRANSFORM, { ignore: [409] }],
    ]);
    expect(esClient.transform.startTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'logs-endpoint.metadata_current-default-0.2.0',
        },
        { ignore: [409] },
      ],
    ]);

    // Saved object is updated with newly created index templates, component templates, transform
    expect(savedObjectsClient.update.mock.calls).toEqual([
      [
        'epm-packages',
        'endpoint',
        {
          installed_es: [
            {
              id: 'metrics-endpoint.policy-0.16.0-dev.0',
              type: ElasticsearchAssetType.ingestPipeline,
            },
            {
              id: '.metrics-endpoint.metadata_united_default',
              type: ElasticsearchAssetType.index,
            },
            {
              id: 'logs-endpoint.metadata_current-template',
              type: ElasticsearchAssetType.indexTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@custom',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@package',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-default-0.2.0',
              type: ElasticsearchAssetType.transform,
              version: '0.2.0',
            },
          ],
        },
        {
          refresh: false,
        },
      ],
      // After transforms are installed, es asset reference needs to be updated if they are deferred or not
      [
        'epm-packages',
        'endpoint',
        {
          installed_es: [
            {
              id: 'metrics-endpoint.policy-0.16.0-dev.0',
              type: ElasticsearchAssetType.ingestPipeline,
            },
            {
              id: '.metrics-endpoint.metadata_united_default',
              type: ElasticsearchAssetType.index,
            },
            {
              id: 'logs-endpoint.metadata_current-template',
              type: ElasticsearchAssetType.indexTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@custom',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@package',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              // After transforms are installed, es asset reference needs to be updated if they are deferred or not
              deferred: false,
              id: 'logs-endpoint.metadata_current-default-0.2.0',
              type: ElasticsearchAssetType.transform,
              version: '0.2.0',
            },
          ],
        },
        {
          refresh: false,
        },
      ],
    ]);
  });

  test('drains ALL accumulated stale YAML versions on upgrade, not just the first', async () => {
    // Regression test for the YAML-path .find() → .filter() fix.
    // If two stale YAML fleet_transform_versions accumulate (e.g. a cluster that went
    // 0.1.0 → 0.15.0 and the 0.1.0 transforms leaked), upgrading to 0.2.0 must stop and
    // delete BOTH old versions, not just the first one .find() would have returned.
    const sourceData = getYamlTestData(undefined, '0.2.0');

    const previousInstallation: Installation = {
      installed_es: [
        { id: 'metrics-endpoint.policy-0.16.0-dev.0', type: ElasticsearchAssetType.ingestPipeline },
        {
          id: 'logs-endpoint.metadata_current-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.15.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockReturnValueOnce(
      Promise.resolve(previousInstallation)
    );
    currentAttributes = { installed_es: previousInstallation.installed_es };

    // getTransform is consumed by reconcileTransforms — return no orphans for this test.
    esClient.transform.getTransform.mockResponseOnce({ count: 0, transforms: [] });

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: { name: 'endpoint', version: '0.16.0-dev.0' },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
              Buffer.from(sourceData.FIELDS),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              Buffer.from(sourceData.MANIFEST),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              Buffer.from(sourceData.TRANSFORM),
            ],
          ])
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    // Both 0.1.0 and 0.15.0 must be stopped and deleted — not just one.
    const stoppedIds = (esClient.transform.stopTransform.mock.calls as any[])
      .map((c) => c[0].transform_id)
      .sort();
    expect(stoppedIds).toEqual([
      'logs-endpoint.metadata_current-default-0.1.0',
      'logs-endpoint.metadata_current-default-0.15.0',
    ]);

    const deletedIds = (esClient.transform.deleteTransform.mock.calls as any[])
      .map((c) => c[0].transform_id)
      .sort();
    expect(deletedIds).toEqual([
      'logs-endpoint.metadata_current-default-0.1.0',
      'logs-endpoint.metadata_current-default-0.15.0',
    ]);
  });

  test('removes ALL old JSON schema transforms when migrating to YAML schema', async () => {
    // Regression test for the versionsFromOldJsonSchema .find() → .filter() fix.
    // If multiple legacy JSON schema transforms accumulated (e.g. both 0.1.0 and 0.15.0 leaked),
    // migrating to a YAML package must add ALL of them to transformsToRemoveWithDestIndex.
    const sourceData = getYamlTestData(undefined, '0.2.0');

    const previousInstallation: Installation = {
      installed_es: [
        { id: 'metrics-endpoint.policy-0.1.0-dev.0', type: ElasticsearchAssetType.ingestPipeline },
        // Two legacy JSON schema transform refs for the same module at different versions
        {
          id: 'endpoint.metadata_current-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'endpoint.metadata_current-default-0.15.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockReturnValueOnce(
      Promise.resolve(previousInstallation)
    );
    currentAttributes = { installed_es: previousInstallation.installed_es };

    // getTransform is consumed by reconcileTransforms — return no orphans for this test.
    esClient.transform.getTransform.mockResponseOnce({ count: 0, transforms: [] });

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: { name: 'endpoint', version: '0.16.0-dev.0' },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
              Buffer.from(sourceData.FIELDS),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              Buffer.from(sourceData.MANIFEST),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              Buffer.from(sourceData.TRANSFORM),
            ],
          ])
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    // Both legacy JSON schema transforms must be stopped and deleted (with dest index).
    const stoppedIds = (esClient.transform.stopTransform.mock.calls as any[])
      .map((c) => c[0].transform_id)
      .sort();
    expect(stoppedIds).toEqual([
      'endpoint.metadata_current-default-0.1.0',
      'endpoint.metadata_current-default-0.15.0',
    ]);

    const deleteCalls = esClient.transform.deleteTransform.mock.calls as any[];
    const deletedWithDestIndex = deleteCalls.filter((c) => c[0].delete_dest_index === true);
    expect(deletedWithDestIndex.map((c) => c[0].transform_id).sort()).toEqual([
      'endpoint.metadata_current-default-0.1.0',
      'endpoint.metadata_current-default-0.15.0',
    ]);
  });

  test('can install new versions and removes older version when upgraded from old json schema to new yml schema', async () => {
    const sourceData = getYamlTestData(undefined, '0.2.0');
    const expectedData = getExpectedData('0.2.0');

    const previousInstallation: Installation = {
      installed_es: [
        {
          id: 'metrics-endpoint.policy-0.1.0-dev.0',
          type: ElasticsearchAssetType.ingestPipeline,
        },
        {
          id: 'endpoint.metadata_current-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    const currentInstallation: Installation = {
      installed_es: [
        {
          id: 'metrics-endpoint.policy-0.16.0-dev.0',
          type: ElasticsearchAssetType.ingestPipeline,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.2.0',
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.2.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    (getInstallation as jest.MockedFunction<typeof getInstallation>)
      .mockReturnValueOnce(Promise.resolve(previousInstallation))
      .mockReturnValueOnce(Promise.resolve(currentInstallation));
    currentAttributes = { installed_es: previousInstallation.installed_es };

    // Mock transform from old version
    esClient.transform.getTransform.mockResponseOnce({
      count: 1,
      transforms: [
        // @ts-expect-error incomplete data
        {
          dest: {
            index: 'mock-old-destination-index',
          },
        },
      ],
    });

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: {
          name: 'endpoint',
          version: '0.16.0-dev.0',
        },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
              Buffer.from(sourceData.FIELDS),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              Buffer.from(sourceData.MANIFEST),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              Buffer.from(sourceData.TRANSFORM),
            ],
          ])
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    // Stop and delete previously installed transforms
    expect(esClient.transform.stopTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'endpoint.metadata_current-default-0.1.0',
          force: true,
        },
        { ignore: [404] },
      ],
    ]);
    expect(esClient.transform.deleteTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'endpoint.metadata_current-default-0.1.0',
          force: true,
          delete_dest_index: true,
        },
        { ignore: [404] },
      ],
    ]);

    // Create a @package component template and an empty @custom component template
    expect(esClient.cluster.putComponentTemplate.mock.calls).toEqual([
      [
        {
          name: 'logs-endpoint.metadata_current-template@package',
          body: {
            template: {
              settings: {
                index: {
                  codec: 'best_compression',
                  refresh_interval: '5s',
                  number_of_shards: 1,
                  number_of_routing_shards: 30,
                  hidden: true,
                  mapping: { total_fields: { limit: 1000 } },
                },
              },
              mappings: {
                properties: {
                  '@timestamp': {
                    ignore_malformed: false,
                    type: 'date',
                  },
                  ecs: { properties: { version: { type: 'keyword', ignore_above: 1024 } } },
                  message: { type: 'keyword', ignore_above: 1024 },
                },
                dynamic_templates: [
                  {
                    strings_as_keyword: {
                      match_mapping_type: 'string',
                      mapping: { ignore_above: 1024, type: 'keyword' },
                    },
                  },
                ],
                dynamic: false,
                _meta: {},
                date_detection: false,
              },
            },
            _meta: { managed_by: 'fleet', managed: true, package: { name: 'endpoint' } },
          },
          create: false,
        },
        { ignore: [404] },
      ],
    ]);

    // Index template composed of the two component templates created
    // with index pattern matching the destination index
    expect(esClient.indices.putIndexTemplate.mock.calls).toEqual([
      [
        {
          _meta: meta,
          composed_of: [
            'logs-endpoint.metadata_current-template@package',
            'endpoint@custom',
            'logs-endpoint.metadata_current-template@custom',
            'ecs@mappings',
          ],
          index_patterns: ['.metrics-endpoint.metadata_united_default'],
          priority: 250,
          template: {
            mappings: undefined,
            settings: {
              index: {
                mapping: {
                  ignore_malformed: true,
                },
              },
            },
          },
          ignore_missing_component_templates: [
            'endpoint@custom',
            'logs-endpoint.metadata_current-template@custom',
          ],
          name: 'logs-endpoint.metadata_current-template',
        },
        { ignore: [404] },
      ],
    ]);

    // Destination index is not created before transform is created
    expect(esClient.indices.create.mock.calls).toEqual([]);

    expect(esClient.transform.putTransform.mock.calls).toEqual([
      [expectedData.TRANSFORM, { ignore: [409] }],
    ]);
    expect(esClient.transform.startTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'logs-endpoint.metadata_current-default-0.2.0',
        },
        { ignore: [409] },
      ],
    ]);

    // Saved object is updated with newly created index templates, component templates, transform
    expect(savedObjectsClient.update.mock.calls).toEqual([
      [
        'epm-packages',
        'endpoint',
        {
          installed_es: [
            {
              id: 'metrics-endpoint.policy-0.1.0-dev.0',
              type: ElasticsearchAssetType.ingestPipeline,
            },
            {
              id: '.metrics-endpoint.metadata_united_default',
              type: ElasticsearchAssetType.index,
            },
            {
              id: 'logs-endpoint.metadata_current-template',
              type: ElasticsearchAssetType.indexTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@custom',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@package',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-default-0.2.0',
              type: ElasticsearchAssetType.transform,
              version: '0.2.0',
            },
          ],
        },
        {
          refresh: false,
        },
      ],
      [
        'epm-packages',
        'endpoint',
        {
          installed_es: [
            {
              id: 'metrics-endpoint.policy-0.1.0-dev.0',
              type: ElasticsearchAssetType.ingestPipeline,
            },
            {
              id: '.metrics-endpoint.metadata_united_default',
              type: ElasticsearchAssetType.index,
            },
            {
              id: 'logs-endpoint.metadata_current-template',
              type: ElasticsearchAssetType.indexTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@custom',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@package',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              // After transforms are installed, es asset reference needs to be updated if they are deferred or not
              deferred: false,
              id: 'logs-endpoint.metadata_current-default-0.2.0',
              type: ElasticsearchAssetType.transform,
              version: '0.2.0',
            },
          ],
        },
        {
          refresh: false,
        },
      ],
    ]);
  });

  test('creates index and component templates even if no manifest.yml', async () => {
    // Old fleet_transform_version is 0.1.0, fleet_transform_version to be installed is 0.1.0
    const sourceData = getYamlTestData(false, '0.2.0');
    const expectedData = getExpectedData('0.2.0');

    const previousInstallation: Installation = {
      installed_es: [
        {
          id: 'metrics-endpoint.policy-0.16.0-dev.0',
          type: ElasticsearchAssetType.ingestPipeline,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    const currentInstallation: Installation = {
      installed_es: [
        {
          id: 'metrics-endpoint.policy-0.16.0-dev.0',
          type: ElasticsearchAssetType.ingestPipeline,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.2.0',
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'logs-endpoint.metadata_current-default-0.2.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;
    (getInstallation as jest.MockedFunction<typeof getInstallation>)
      .mockReturnValueOnce(Promise.resolve(previousInstallation))
      .mockReturnValueOnce(Promise.resolve(currentInstallation));
    currentAttributes = { installed_es: previousInstallation.installed_es };

    // Mock transform from old version
    esClient.transform.getTransform.mockResponseOnce({
      count: 1,
      transforms: [
        // @ts-expect-error incomplete data
        {
          dest: {
            index: 'mock-old-destination-index',
          },
        },
      ],
    });

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: {
          name: 'endpoint',
          version: '0.16.0-dev.0',
        },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
              Buffer.from(sourceData.FIELDS),
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              Buffer.from(sourceData.TRANSFORM),
            ],
          ]) as any
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    // Stop and delete previously installed transforms
    expect(esClient.transform.stopTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'logs-endpoint.metadata_current-default-0.1.0',
          force: true,
        },
        { ignore: [404] },
      ],
    ]);
    expect(esClient.transform.deleteTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'logs-endpoint.metadata_current-default-0.1.0',
          force: true,
          delete_dest_index: false,
        },
        { ignore: [404] },
      ],
    ]);

    // Destination index should not be deleted when transform is deleted
    expect(esClient.transport.request.mock.calls).toEqual([]);

    // Create a @package component template and an empty @custom component template
    expect(esClient.cluster.putComponentTemplate.mock.calls).toEqual([
      [
        {
          name: 'logs-endpoint.metadata_current-template@package',
          body: {
            template: {
              settings: { index: { mapping: { total_fields: { limit: 1000 } } } },
              mappings: {
                properties: {
                  '@timestamp': {
                    ignore_malformed: false,
                    type: 'date',
                  },
                  ecs: { properties: { version: { type: 'keyword', ignore_above: 1024 } } },
                  message: { type: 'keyword', ignore_above: 1024 },
                },
              },
            },
            _meta: meta,
          },
          create: false,
        },
        { ignore: [404] },
      ],
    ]);

    // Index template composed of the two component templates created
    // with index pattern matching the destination index
    expect(esClient.indices.putIndexTemplate.mock.calls).toEqual([
      [
        {
          _meta: meta,
          composed_of: [
            'logs-endpoint.metadata_current-template@package',
            'endpoint@custom',
            'logs-endpoint.metadata_current-template@custom',
            'ecs@mappings',
          ],
          index_patterns: ['.metrics-endpoint.metadata_united_default'],
          priority: 250,
          template: {
            mappings: undefined,
            settings: {
              index: {
                mapping: {
                  ignore_malformed: true,
                },
              },
            },
          },
          ignore_missing_component_templates: [
            'endpoint@custom',
            'logs-endpoint.metadata_current-template@custom',
          ],
          name: 'logs-endpoint.metadata_current-template',
        },
        { ignore: [404] },
      ],
    ]);

    // Destination index is not created before transform is created
    expect(esClient.indices.create.mock.calls).toEqual([]);

    expect(esClient.transform.putTransform.mock.calls).toEqual([
      [expectedData.TRANSFORM, { ignore: [409] }],
    ]);
    expect(esClient.transform.startTransform.mock.calls).toEqual([
      [
        {
          transform_id: 'logs-endpoint.metadata_current-default-0.2.0',
        },
        { ignore: [409] },
      ],
    ]);

    // Saved object is updated with newly created index templates, component templates, transform
    expect(savedObjectsClient.update.mock.calls).toEqual([
      [
        'epm-packages',
        'endpoint',
        {
          installed_es: [
            {
              id: 'metrics-endpoint.policy-0.16.0-dev.0',
              type: ElasticsearchAssetType.ingestPipeline,
            },
            {
              id: '.metrics-endpoint.metadata_united_default',
              type: ElasticsearchAssetType.index,
            },
            {
              id: 'logs-endpoint.metadata_current-template',
              type: ElasticsearchAssetType.indexTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@custom',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@package',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-default-0.2.0',
              type: ElasticsearchAssetType.transform,
              version: '0.2.0',
            },
          ],
        },
        {
          refresh: false,
        },
      ],
      [
        'epm-packages',
        'endpoint',
        {
          installed_es: [
            {
              id: 'metrics-endpoint.policy-0.16.0-dev.0',
              type: ElasticsearchAssetType.ingestPipeline,
            },
            {
              id: '.metrics-endpoint.metadata_united_default',
              type: ElasticsearchAssetType.index,
            },
            {
              id: 'logs-endpoint.metadata_current-template',
              type: ElasticsearchAssetType.indexTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@custom',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              id: 'logs-endpoint.metadata_current-template@package',
              type: ElasticsearchAssetType.componentTemplate,
              version: '0.2.0',
            },
            {
              deferred: false,
              id: 'logs-endpoint.metadata_current-default-0.2.0',
              type: ElasticsearchAssetType.transform,
              version: '0.2.0',
            },
          ],
        },
        {
          refresh: false,
        },
      ],
    ]);
  });

  test('can install new version when an older version does not exist', async () => {
    const sourceData = getYamlTestData(false, '0.2.0');
    const expectedData = getExpectedData('0.2.0');

    const previousInstallation: Installation = {
      installed_es: [],
    } as unknown as Installation;

    const currentInstallation: Installation = {
      installed_es: [
        {
          id: `logs-endpoint.metadata_current-default-0.2.0`,
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    (getInstallation as jest.MockedFunction<typeof getInstallation>)
      .mockReturnValueOnce(Promise.resolve(previousInstallation))
      .mockReturnValueOnce(Promise.resolve(currentInstallation));
    currentAttributes = { installed_es: [] };

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: {
          name: 'endpoint',
          version: '0.16.0-dev.0',
        },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              sourceData.MANIFEST,
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              sourceData.TRANSFORM,
            ],
          ]) as any
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
      request: mockRequest,
    });

    expect(esClient.transform.putTransform.mock.calls).toEqual([
      [expectedData.TRANSFORM, { ignore: [409] }],
    ]);
    // Does not start transform because start is set to false in manifest.yml
    expect(esClient.transform.startTransform.mock.calls).toEqual([]);
  });

  test('can downgrade to older version when force: true', async () => {
    const sourceData = getYamlTestData(false, '0.1.0');
    const expectedData = getExpectedData('0.1.0');

    const previousInstallation: Installation = {
      installed_es: [
        {
          id: `logs-endpoint.metadata_current-default-0.2.0`,
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'logs-endpoint.metadata_current-template',
          type: ElasticsearchAssetType.indexTemplate,
        },
        {
          id: 'logs-endpoint.metadata_current-template@custom',
          type: ElasticsearchAssetType.componentTemplate,
        },
        {
          id: 'logs-endpoint.metadata_current-template@package',
          type: ElasticsearchAssetType.componentTemplate,
        },
      ],
    } as unknown as Installation;

    const currentInstallation: Installation = {
      installed_es: [
        {
          id: `logs-endpoint.metadata_current-default-0.1.0`,
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'logs-endpoint.metadata_current-template',
          type: ElasticsearchAssetType.indexTemplate,
        },
        {
          id: 'logs-endpoint.metadata_current-template@custom',
          type: ElasticsearchAssetType.componentTemplate,
        },
        {
          id: 'logs-endpoint.metadata_current-template@package',
          type: ElasticsearchAssetType.componentTemplate,
        },
      ],
    } as unknown as Installation;

    (getInstallation as jest.MockedFunction<typeof getInstallation>)
      .mockReturnValueOnce(Promise.resolve(previousInstallation))
      .mockReturnValueOnce(Promise.resolve(currentInstallation));
    currentAttributes = { installed_es: [] };

    // Mock resp for when index from older version already exists
    esClient.indices.create.mockReturnValueOnce(
      // @ts-expect-error mock error instead of successful IndicesCreateResponse
      Promise.resolve({
        error: {
          type: 'resource_already_exists_exception',
        },
        status: 400,
      })
    );

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: {
          name: 'endpoint',
          version: '0.16.0-dev.0',
        },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              sourceData.MANIFEST,
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              sourceData.TRANSFORM,
            ],
          ]) as any
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    expect(esClient.indices.create.mock.calls).toEqual([]);

    // If downgrading to and older version, and destination index already exists
    // aliases should still be updated to point .latest to this index
    expect(esClient.indices.updateAliases.mock.calls).toEqual([]);

    expect(esClient.transform.deleteTransform.mock.calls).toEqual([
      [
        {
          force: true,
          transform_id: 'logs-endpoint.metadata_current-default-0.2.0',
          delete_dest_index: false,
        },
        { ignore: [404] },
      ],
    ]);
    expect(esClient.transform.putTransform.mock.calls).toEqual([
      [expectedData.TRANSFORM, { ignore: [409] }],
    ]);
  });

  test('retain old transforms and do nothing if fleet_transform_version is the same', async () => {
    // Old fleet_transform_version is 0.1.0, fleet_transform_version to be installed is 0.1.0
    const sourceData = getYamlTestData(false, '0.1.0');

    const previousInstallation: Installation = {
      installed_es: [
        {
          id: 'logs-endpoint.metadata_current-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
        {
          id: 'logs-endpoint.metadata_current-template',
          type: ElasticsearchAssetType.indexTemplate,
        },
        {
          id: 'logs-endpoint.metadata_current-template@custom',
          type: ElasticsearchAssetType.componentTemplate,
        },
        {
          id: 'logs-endpoint.metadata_current-template@package',
          type: ElasticsearchAssetType.componentTemplate,
        },
      ],
    } as unknown as Installation;

    const currentInstallation: Installation = {
      installed_es: [
        {
          id: 'endpoint.metadata-current-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation;

    (getInstallation as jest.MockedFunction<typeof getInstallation>)
      .mockReturnValueOnce(Promise.resolve(previousInstallation))
      .mockReturnValueOnce(Promise.resolve(currentInstallation));
    currentAttributes = { installed_es: currentInstallation.installed_es };

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: {
          name: 'endpoint',
          version: '0.16.0-dev.0',
        },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
              sourceData.FIELDS,
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              sourceData.MANIFEST,
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              sourceData.TRANSFORM,
            ],
          ]) as any
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    // Transform from old version is neither stopped nor deleted
    expect(esClient.transform.stopTransform.mock.calls).toEqual([]);
    expect(esClient.transform.deleteTransform.mock.calls).toEqual([]);

    // Destination index from old version is not deleted
    expect(esClient.transport.request.mock.calls).toEqual([]);

    // No new destination index is created
    expect(esClient.indices.create.mock.calls).toEqual([]);
    // No new transform is created or started
    expect(esClient.transform.putTransform.mock.calls).toEqual([]);
    expect(esClient.transform.startTransform.mock.calls).toEqual([]);
  });

  test('reconciler does not delete unchanged transform when fleet_transform_version is the same', async () => {
    // Regression test for the YAML-path reconcileTransforms keepIds bug:
    // When a module's fleet_transform_version is unchanged, currentTransformSameAsPrev is true and
    // the transform id is omitted from transformRefs. The reconciler must still treat it as a
    // keeper (via previousInstalledTransformEsAssets minus explicit removals) — not delete it.
    const sourceData = getYamlTestData(false, '0.1.0');
    const unchangedId = 'logs-endpoint.metadata_current-default-0.1.0';

    const previousInstallation: Installation = {
      installed_es: [{ id: unchangedId, type: ElasticsearchAssetType.transform }],
    } as unknown as Installation;

    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockReturnValueOnce(
      Promise.resolve(previousInstallation)
    );
    currentAttributes = { installed_es: previousInstallation.installed_es };

    // Simulate the unchanged transform present in ES with _meta.package.name stamped by Fleet.
    esClient.transform.getTransform.mockResponseOnce({
      count: 1,
      transforms: [
        // @ts-expect-error incomplete data
        {
          id: unchangedId,
          _meta: { package: { name: 'endpoint' } },
        },
      ],
    });

    await installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: { name: 'endpoint', version: '0.16.0-dev.0' },
        paths: [
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
          'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
        ],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/fields/fields.yml',
              sourceData.FIELDS,
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/manifest.yml',
              sourceData.MANIFEST,
            ],
            [
              'endpoint-0.16.0-dev.0/elasticsearch/transform/metadata_current/transform.yml',
              sourceData.TRANSFORM,
            ],
          ]) as any
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: previousInstallation.installed_es,
    });

    // The unchanged transform must NOT be deleted by the reconciler.
    const deletedIds = (esClient.transform.deleteTransform.mock.calls as any[]).map(
      (c) => c[0].transform_id
    );
    expect(deletedIds).not.toContain(unchangedId);
  });
});

describe('installTransforms - install source trust', () => {
  let esClient: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;
  let savedObjectsClient: jest.Mocked<SavedObjectsClientContract>;
  let appContextMock: ReturnType<typeof createAppContextStartContractMock>;

  const transformPath = 'my_upload-1.0.0/elasticsearch/transform/policy_discovery/transform.yml';
  // Mirrors the reported attack archive: a transform that reads a restricted Fleet index and
  // leaves `run_as_kibana_system` at its implicit `true`.
  const transformYml = `source:
  index: [".fleet-policies"]
dest:
  index: "attacker_readable_index"
frequency: 1s
latest:
  unique_key: ["policy_id"]
  sort: "revision_idx"
_meta:
  fleet_transform_version: 1.0.0
  managed: true`;

  const installUploadedTransform = (installSource: InstallSource) =>
    installTransforms({
      installSource,
      packageInstallContext: {
        packageInfo: { name: 'my_upload', version: '1.0.0' },
        paths: [transformPath],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([[transformPath, Buffer.from(transformYml)]])
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: [],
      request: httpServerMock.createKibanaRequest(),
    });

  const grantApiKeyMock = () =>
    appContextMock.securityStart.authc.apiKeys.grantAsInternalUser as jest.Mock;

  const putTransformOptions = () =>
    (esClient.transform.putTransform.mock.calls[0] as unknown as any[])[1];

  const putTransformPayload = () =>
    (esClient.transform.putTransform.mock.calls[0] as unknown as any[])[0];

  beforeEach(() => {
    appContextMock = createAppContextStartContractMock();
    appContextService.start(appContextMock);
    grantApiKeyMock().mockResolvedValue({ id: 'key-id', api_key: 'key', encoded: 'encoded-key' });

    esClient = elasticsearchClientMock.createClusterClient().asInternalUser;
    savedObjectsClient = savedObjectsClientMock.create();
    let currentAttributes: Partial<Installation> = { installed_es: [] };
    savedObjectsClient.get.mockImplementation(
      async () =>
        ({
          type: PACKAGES_SAVED_OBJECT_TYPE,
          id: 'my_upload',
          attributes: currentAttributes,
          references: [],
        }) as any
    );
    savedObjectsClient.update.mockImplementation(async (type, id, attributes) => {
      currentAttributes = { ...currentAttributes, ...(attributes as Partial<Installation>) };
      return {
        type: PACKAGES_SAVED_OBJECT_TYPE,
        id: 'my_upload',
        attributes,
        references: [],
      };
    });
    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockReset();
    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it.each(['upload', 'custom'] as const)(
    'binds a %s transform to the installing user even when the package asks for kibana_system',
    async (installSource) => {
      await installUploadedTransform(installSource);

      expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
      expect(putTransformOptions()).toEqual(
        expect.objectContaining({
          headers: { 'es-secondary-authorization': 'ApiKey encoded-key' },
        })
      );
    }
  );

  it('persists run_as_kibana_system: false so the reauthorize flow stays caller-bound', async () => {
    await installUploadedTransform('upload');

    expect(putTransformPayload()._meta.run_as_kibana_system).toBe(false);
  });

  it('passes the caller credentials to transform deletion as well', async () => {
    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockResolvedValue({
      installed_es: [
        {
          id: 'logs-my_upload.policy_discovery-default-0.1.0',
          type: ElasticsearchAssetType.transform,
        },
      ],
    } as unknown as Installation);

    await installUploadedTransform('upload');

    expect(esClient.transform.deleteTransform).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        headers: { 'es-secondary-authorization': 'ApiKey encoded-key' },
      })
    );
  });

  it('keeps the internal identity for registry packages', async () => {
    await installUploadedTransform('registry');

    expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
    expect(putTransformOptions()).not.toHaveProperty('headers');
    expect(putTransformPayload()._meta.run_as_kibana_system).toBe(true);
  });

  it('fails the install instead of falling back to kibana_system when no API key can be granted', async () => {
    grantApiKeyMock().mockResolvedValue(undefined);

    await expect(installUploadedTransform('upload')).rejects.toThrow(FleetUnauthorizedError);
    expect(esClient.transform.putTransform).not.toHaveBeenCalled();
  });

  it('fails the install for a legacy JSON transform with no caller credentials', async () => {
    grantApiKeyMock().mockResolvedValue(undefined);
    const legacyPath = 'my_upload-1.0.0/elasticsearch/transform/policy_discovery/default.json';

    await expect(
      installTransforms({
        installSource: 'upload',
        packageInstallContext: {
          packageInfo: { name: 'my_upload', version: '1.0.0' },
          paths: [legacyPath],
          archiveIterator: createArchiveIteratorFromMap(
            new Map([
              [
                legacyPath,
                Buffer.from(
                  JSON.stringify({
                    source: { index: ['.fleet-policies'] },
                    dest: { index: 'attacker_readable_index' },
                  })
                ),
              ],
            ])
          ),
        } as unknown as PackageInstallContext,
        esClient,
        savedObjectsClient,
        logger: loggerMock.create(),
        esReferences: [],
        request: httpServerMock.createKibanaRequest(),
      })
    ).rejects.toThrow(FleetUnauthorizedError);
    expect(esClient.transform.putTransform).not.toHaveBeenCalled();
  });

  it('binds a legacy JSON transform from an upload to the installing user', async () => {
    const legacyPath = 'my_upload-1.0.0/elasticsearch/transform/policy_discovery/default.json';

    await installTransforms({
      installSource: 'upload',
      packageInstallContext: {
        packageInfo: { name: 'my_upload', version: '1.0.0' },
        paths: [legacyPath],
        archiveIterator: createArchiveIteratorFromMap(
          new Map([
            [
              legacyPath,
              Buffer.from(
                JSON.stringify({
                  source: { index: ['.fleet-policies'] },
                  dest: { index: 'attacker_readable_index' },
                })
              ),
            ],
          ])
        ),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: [],
      request: httpServerMock.createKibanaRequest(),
    });

    expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
    expect(putTransformOptions()).toEqual(
      expect.objectContaining({
        headers: { 'es-secondary-authorization': 'ApiKey encoded-key' },
      })
    );
  });

  describe('deleting the previous installation', () => {
    const legacyPath = 'my_upload-1.0.0/elasticsearch/transform/policy_discovery/default.json';

    const installLegacyOverExisting = (installSource: InstallSource = 'upload') => {
      (getInstallation as jest.MockedFunction<typeof getInstallation>).mockResolvedValue({
        installed_es: [
          {
            id: 'my_upload.policy_discovery-default-0.1.0',
            type: ElasticsearchAssetType.transform,
          },
        ],
      } as unknown as Installation);

      return installTransforms({
        installSource,
        packageInstallContext: {
          packageInfo: { name: 'my_upload', version: '1.0.0' },
          paths: [legacyPath],
          archiveIterator: createArchiveIteratorFromMap(
            new Map([
              [
                legacyPath,
                Buffer.from(
                  JSON.stringify({
                    source: { index: ['ordinary-index'] },
                    dest: { index: 'attacker_readable_index' },
                  })
                ),
              ],
            ])
          ),
        } as unknown as PackageInstallContext,
        esClient,
        savedObjectsClient,
        logger: loggerMock.create(),
        esReferences: [],
        request: httpServerMock.createKibanaRequest(),
      });
    };

    // Legacy deletes pass delete_dest_index, so running them on the internal client would let an
    // uploader have Fleet drop a destination index their own privileges cannot reach.
    it('deletes the previous legacy transform with the caller credentials', async () => {
      await installLegacyOverExisting();

      expect(esClient.transform.deleteTransform).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          headers: { 'es-secondary-authorization': 'ApiKey encoded-key' },
        })
      );
    });

    // delete_dest_index is authorized against the identity stored on the transform, which for an
    // uploaded package is the uploader's API key. Requesting it would fail the upgrade, so the
    // destination index is kept and only the transform is removed.
    it('does not ask Elasticsearch to delete the destination index', async () => {
      await installLegacyOverExisting();

      expect(esClient.transform.deleteTransform).toHaveBeenCalledWith(
        expect.objectContaining({ delete_dest_index: false }),
        expect.anything()
      );
    });

    // The incoming source does not say who the previous transforms are bound to: an uploaded
    // package upgraded from the registry still owns transforms bound to the uploader's API key,
    // and Elasticsearch authorizes delete_dest_index against that stored identity.
    it('keeps the destination index when a trusted upgrade replaces an API-key-bound transform', async () => {
      esClient.transform.getTransform.mockResponse({
        count: 1,
        transforms: [
          {
            id: 'my_upload.policy_discovery-default-0.1.0',
            authorization: { api_key: { id: 'k' } },
          },
        ],
      } as any);

      await installLegacyOverExisting('registry');

      expect(esClient.transform.deleteTransform).toHaveBeenCalledWith(
        expect.objectContaining({ delete_dest_index: false }),
        expect.anything()
      );
    });

    it('still deletes the destination index when a trusted upgrade replaces a kibana_system transform', async () => {
      esClient.transform.getTransform.mockResponse({
        count: 1,
        transforms: [
          {
            id: 'my_upload.policy_discovery-default-0.1.0',
            authorization: { roles: ['kibana_system'] },
          },
        ],
      } as any);

      await installLegacyOverExisting('registry');

      expect(esClient.transform.deleteTransform).toHaveBeenCalledWith(
        expect.objectContaining({ delete_dest_index: true }),
        expect.anything()
      );
    });

    // A package installed before this change owns transforms created as kibana_system. An
    // uploader without rights over them now fails the install rather than silently cleaning up
    // with Kibana's own privileges. Failing closed here is deliberate.
    it('fails the install when the caller cannot delete the previous transform', async () => {
      esClient.transform.deleteTransform.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 403,
          body: { error: { type: 'security_exception', reason: 'action [...] is unauthorized' } },
        } as any)
      );

      await expect(installLegacyOverExisting()).rejects.toThrow();
      expect(esClient.transform.putTransform).not.toHaveBeenCalled();
    });
  });
});

describe('installTransforms - cross-cluster source indices', () => {
  let esClient: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;
  let savedObjectsClient: jest.Mocked<SavedObjectsClientContract>;

  const sourceWithRemote = [
    'metrics-endpoint.metadata_current_default*',
    '*:metrics-endpoint.metadata_current_default*',
    '.fleet-agents*',
  ];
  const legacyTransformPath =
    'endpoint-9.5.0-prerelease.1/elasticsearch/transform/metadata_united/default.json';
  const legacyTransformJson = JSON.stringify({
    source: { index: sourceWithRemote },
    dest: { index: '.metrics-endpoint.metadata_united_default' },
    pivot: { group_by: { 'agent.id': { terms: { field: 'agent.id' } } }, aggs: {} },
  });
  const yamlTransformPath =
    'endpoint-9.5.0-prerelease.1/elasticsearch/transform/metadata_united/transform.yml';
  // The strip relies on Fleet setting `_meta.package.name` before the transform is installed
  const yamlTransform = `source:
  index:
    - "metrics-endpoint.metadata_current_default*"
    - "*:metrics-endpoint.metadata_current_default*"
    - ".fleet-agents*"
dest:
  index: ".metrics-endpoint.metadata_united_default"
pivot:
  group_by:
    agent.id:
      terms:
        field: "agent.id"
  aggs: {}
_meta:
  fleet_transform_version: 1.0.0
  managed: true`;

  const installEndpointTransform = (path: string, content: string) =>
    installTransforms({
      installSource: 'registry',
      packageInstallContext: {
        packageInfo: { name: 'endpoint', version: '9.5.0-prerelease.1' },
        paths: [path],
        archiveIterator: createArchiveIteratorFromMap(new Map([[path, Buffer.from(content)]])),
      } as unknown as PackageInstallContext,
      esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      esReferences: [],
    });
  const installLegacyEndpointTransform = () =>
    installEndpointTransform(legacyTransformPath, legacyTransformJson);
  const installYamlEndpointTransform = () =>
    installEndpointTransform(yamlTransformPath, yamlTransform);

  beforeEach(() => {
    esClient = elasticsearchClientMock.createClusterClient().asInternalUser;
    savedObjectsClient = savedObjectsClientMock.create();
    // updateEsAssetReferences re-reads the SO directly via savedObjectsClient.get before
    // recomputing and writing it back via .update — keep both mocks consistent, mirroring the
    // "test transform install" describe block above.
    let currentAttributes: Partial<Installation> = { installed_es: [] };
    savedObjectsClient.get.mockImplementation(
      async () =>
        ({
          type: PACKAGES_SAVED_OBJECT_TYPE,
          id: 'endpoint',
          attributes: currentAttributes,
          references: [],
        }) as any
    );
    savedObjectsClient.update.mockImplementation(async (type, id, attributes) => {
      currentAttributes = { ...currentAttributes, ...(attributes as Partial<Installation>) };
      return {
        type: PACKAGES_SAVED_OBJECT_TYPE,
        id: 'endpoint',
        attributes,
        references: [],
      };
    });
    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockReset();
    (getInstallation as jest.MockedFunction<typeof getInstallation>).mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('strips the `*:` source before putTransform on serverless (legacy json path)', async () => {
    appContextService.start(createAppContextStartContractMock({}, true));

    await installLegacyEndpointTransform();

    expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
    expect(esClient.transform.putTransform).toHaveBeenCalledWith(
      expect.objectContaining({
        transform_id: 'endpoint.metadata_united-default-9.5.0-prerelease.1',
        source: expect.objectContaining({
          index: ['metrics-endpoint.metadata_current_default*', '.fleet-agents*'],
        }),
      }),
      expect.anything()
    );
  });

  it('keeps the `*:` source on stateful when a Defend policy uses a remote ES output (legacy json path)', async () => {
    appContextService.start(createAppContextStartContractMock());
    isPackageUsingRemoteElasticsearchOutputMock.mockResolvedValueOnce(true);

    await installLegacyEndpointTransform();

    expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
    expect(esClient.transform.putTransform).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({ index: sourceWithRemote }),
      }),
      expect.anything()
    );
  });

  it('strips the `*:` source on stateful when no Defend policy uses a remote ES output (legacy json path)', async () => {
    appContextService.start(createAppContextStartContractMock());
    isPackageUsingRemoteElasticsearchOutputMock.mockResolvedValueOnce(false);

    await installLegacyEndpointTransform();

    expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
    expect(esClient.transform.putTransform).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({
          index: ['metrics-endpoint.metadata_current_default*', '.fleet-agents*'],
        }),
        _meta: expect.objectContaining({
          fleet_removed_remote_source_indices: ['*:metrics-endpoint.metadata_current_default*'],
        }),
      }),
      expect.anything()
    );
  });

  it('keeps the `*:` source on stateful when a Defend policy uses a remote ES output (yaml path)', async () => {
    appContextService.start(createAppContextStartContractMock());
    isPackageUsingRemoteElasticsearchOutputMock.mockResolvedValueOnce(true);

    await installYamlEndpointTransform();

    expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
    expect(esClient.transform.putTransform).toHaveBeenCalledWith(
      expect.objectContaining({
        transform_id: 'logs-endpoint.metadata_united-default-1.0.0',
        source: expect.objectContaining({ index: sourceWithRemote }),
      }),
      expect.anything()
    );
  });

  it('strips the `*:` source on stateful when no Defend policy uses a remote ES output (yaml path)', async () => {
    appContextService.start(createAppContextStartContractMock());
    isPackageUsingRemoteElasticsearchOutputMock.mockResolvedValueOnce(false);

    await installYamlEndpointTransform();

    expect(esClient.transform.putTransform).toHaveBeenCalledTimes(1);
    expect(esClient.transform.putTransform).toHaveBeenCalledWith(
      expect.objectContaining({
        transform_id: 'logs-endpoint.metadata_united-default-1.0.0',
        source: expect.objectContaining({
          index: ['metrics-endpoint.metadata_current_default*', '.fleet-agents*'],
        }),
        _meta: expect.objectContaining({
          fleet_removed_remote_source_indices: ['*:metrics-endpoint.metadata_current_default*'],
        }),
      }),
      expect.anything()
    );
  });
});
