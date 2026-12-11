/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { range } from 'lodash';

import { createAppContextStartContractMock } from '../../../../mocks';
import { appContextService } from '../../..';
import { loadDatastreamsFieldsFromYaml } from '../../fields/field';
import type { PackageInstallContext, RegistryDataStream } from '../../../../../common/types';
import type { ExperimentalFeatures } from '../../../../../common/experimental_features';
import { createArchiveIteratorFromMap } from '../../archive/archive_iterator';

import { saveSettings } from '../../../settings';

import { prepareDataStreamTemplates, prepareTemplate, prepareToInstallTemplates } from './install';

jest.mock('../../fields/field', () => ({
  ...jest.requireActual('../../fields/field'),
  loadDatastreamsFieldsFromYaml: jest.fn(),
}));

jest.mock('../../../settings', () => ({
  getSettingsOrUndefined: jest.fn().mockResolvedValue({
    ilm_migration_status: {},
  }),
  saveSettings: jest.fn(),
}));

const mockedLoadFieldsFromYaml = loadDatastreamsFieldsFromYaml as jest.MockedFunction<
  typeof loadDatastreamsFieldsFromYaml
>;
const packageInstallContext = {
  packageInfo: { name: 'package', version: '0.0.1' },
} as PackageInstallContext;

describe('EPM index template install', () => {
  beforeEach(async () => {
    appContextService.start(
      createAppContextStartContractMock({}, undefined, undefined, {
        enableOtelIntegrations: true,
      } as ExperimentalFeatures)
    );

    mockedLoadFieldsFromYaml.mockReturnValue([
      {
        name: 'test_dimension',
        dimension: true,
        type: 'keyword',
      },
    ]);
  });

  describe('prepareTemplate', () => {
    it('should use correct priority and index_patterns for data stream with dataset_is_prefix not set', async () => {
      const dataStreamDatasetIsPrefixUnset = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
      } as RegistryDataStream;

      const templateIndexPatternDatasetIsPrefixUnset = 'metrics-package.dataset-*';
      const templatePriorityDatasetIsPrefixUnset = 200;
      const {
        indexTemplate: { indexTemplate },
      } = await prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream: dataStreamDatasetIsPrefixUnset,
        ilmMigrationStatusMap: new Map(),
      });
      expect(indexTemplate.priority).toBe(templatePriorityDatasetIsPrefixUnset);
      expect(indexTemplate.index_patterns).toEqual([templateIndexPatternDatasetIsPrefixUnset]);
    });

    it('should use correct priority and index_patterns for data stream with dataset_is_prefix set to false', async () => {
      const dataStreamDatasetIsPrefixFalse = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        dataset_is_prefix: false,
      } as RegistryDataStream;

      const templateIndexPatternDatasetIsPrefixFalse = 'metrics-package.dataset-*';
      const templatePriorityDatasetIsPrefixFalse = 200;
      const {
        indexTemplate: { indexTemplate },
      } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream: dataStreamDatasetIsPrefixFalse,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.priority).toBe(templatePriorityDatasetIsPrefixFalse);
      expect(indexTemplate.index_patterns).toEqual([templateIndexPatternDatasetIsPrefixFalse]);
    });

    it('should use correct priority and index_patterns for data stream with dataset_is_prefix set to true', async () => {
      const dataStreamDatasetIsPrefixTrue = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        dataset_is_prefix: true,
      } as RegistryDataStream;

      const templateIndexPatternDatasetIsPrefixTrue = 'metrics-package.dataset.*-*';
      const templatePriorityDatasetIsPrefixTrue = 150;
      const {
        indexTemplate: { indexTemplate },
      } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream: dataStreamDatasetIsPrefixTrue,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.priority).toBe(templatePriorityDatasetIsPrefixTrue);
      expect(indexTemplate.index_patterns).toEqual([templateIndexPatternDatasetIsPrefixTrue]);
    });

    it('should set source mode to synthetics if specified', async () => {
      const dataStreamDatasetIsPrefixTrue = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        dataset_is_prefix: true,
        elasticsearch: {
          source_mode: 'synthetic',
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream: dataStreamDatasetIsPrefixTrue,
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['metrics-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no mappings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping).toHaveProperty('source');
      expect(packageTemplate.settings?.index?.mapping?.source).toEqual({ mode: 'synthetic' });
    });

    it('should set source mode to synthetics if index_mode:time_series', async () => {
      const dataStreamDatasetIsPrefixTrue = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        dataset_is_prefix: true,
        elasticsearch: {
          index_mode: 'time_series',
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream: dataStreamDatasetIsPrefixTrue,
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['metrics-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no settings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping).toHaveProperty('source');
      expect(packageTemplate.settings?.index?.mapping?.source).toEqual({ mode: 'synthetic' });
    });

    it('should not set source mode to synthetics if index_mode:time_series and user disabled synthetic', async () => {
      const dataStreamDatasetIsPrefixTrue = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        dataset_is_prefix: true,
        elasticsearch: {
          index_mode: 'time_series',
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        dataStream: dataStreamDatasetIsPrefixTrue,
        fieldAssetsMap: new Map(),
        experimentalDataStreamFeature: {
          data_stream: 'metrics-package.dataset',
          features: {
            synthetic_source: false,
            tsdb: false,
            doc_value_only_numeric: false,
            doc_value_only_other: false,
          },
        },
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['metrics-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no settings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping).not.toHaveProperty('source');
    });

    it('should not set source mode to synthetics if specified but user disabled it', async () => {
      const dataStreamDatasetIsPrefixTrue = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        dataset_is_prefix: true,
        elasticsearch: {
          source_mode: 'synthetic',
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        dataStream: dataStreamDatasetIsPrefixTrue,
        fieldAssetsMap: new Map(),
        experimentalDataStreamFeature: {
          data_stream: 'metrics-package.dataset',
          features: {
            synthetic_source: false,
            tsdb: false,
            doc_value_only_numeric: false,
            doc_value_only_other: false,
          },
        },
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['metrics-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no settings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping).not.toHaveProperty('source');
    });

    it('should set index_mode time series if index_mode:time_series', async () => {
      const dataStreamDatasetIsPrefixTrue = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        dataset_is_prefix: true,
        elasticsearch: {
          index_mode: 'time_series',
        },
      } as RegistryDataStream;

      const { indexTemplate } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream: dataStreamDatasetIsPrefixTrue,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.template.settings).toEqual({
        index: { mode: 'time_series' },
      });
    });

    it('should default OTel metrics data streams to time_series index mode', () => {
      const otelIntegrationPackageInstallContext = {
        packageInfo: {
          name: 'supabase',
          version: '0.1.0',
          type: 'integration',
          policy_templates: [
            {
              name: 'supabase',
              title: 'Supabase',
              inputs: [
                { type: 'otelcol', title: 'OTel Prometheus', description: 'Collect metrics' },
              ],
            },
          ],
        },
        paths: [],
        archiveIterator: {},
      } as any as PackageInstallContext;

      const dataStream = {
        type: 'metrics',
        dataset: 'supabase.metrics',
        title: 'Supabase Metrics',
        release: 'experimental',
        package: 'supabase',
        path: 'metrics',
        ingest_pipeline: 'default',
        streams: [{ input: 'otelcol', title: 'Supabase Metrics' }],
      } as RegistryDataStream;

      const { indexTemplate } = prepareTemplate({
        packageInstallContext: otelIntegrationPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.template.settings).toEqual({
        index: { mode: 'time_series' },
      });
      expect(indexTemplate.indexTemplate.index_patterns).toEqual([
        'metrics-supabase.metrics.otel-*',
      ]);
    });

    it('should not default OTel non-metrics data streams to time_series index mode', () => {
      const otelIntegrationPackageInstallContext = {
        packageInfo: {
          name: 'integration_otel',
          version: '1.0.0',
          type: 'integration',
          policy_templates: [
            {
              name: 'integration_otel',
              title: 'Integration OTel',
              inputs: [{ type: 'otelcol', title: 'OTel', description: 'Collect OTel data' }],
            },
          ],
        },
        paths: [],
        archiveIterator: {},
      } as any as PackageInstallContext;

      const dataStream = {
        type: 'logs',
        dataset: 'integration_otel.otel_logs',
        title: 'OTel logs',
        release: 'experimental',
        package: 'integration_otel',
        path: 'otel_logs',
        ingest_pipeline: 'default',
        streams: [{ input: 'otelcol', title: 'OTel logs' }],
      } as RegistryDataStream;

      const { indexTemplate } = prepareTemplate({
        packageInstallContext: otelIntegrationPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.template.settings).toEqual({
        index: {},
      });
    });

    it('should not default non-OTel metrics data streams to time_series index mode', () => {
      const dataStream = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        streams: [{ input: 'system/metrics', title: 'System metrics' }],
      } as RegistryDataStream;

      const { indexTemplate } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.template.settings).toEqual({
        index: {},
      });
    });

    it('should set ignore_malformed in settings', () => {
      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        elasticsearch: {
          'index_template.settings': {
            index: {
              mapping: {
                ignored_malformed: true,
              },
            },
          },
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        dataStream,
        fieldAssetsMap: new Map(),
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['logs-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no settings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping).toEqual(
        expect.objectContaining({ ignored_malformed: true })
      );
    });

    it('should work with default total_fields.limit in settings', () => {
      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        dataStream,
        fieldAssetsMap: new Map(),
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['logs-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no settings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping?.total_fields).toEqual(
        expect.objectContaining({ limit: 1000 })
      );
    });

    it('should work with extended total_fields.limit in settings due to more than 500 fields', () => {
      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
      } as RegistryDataStream;

      mockedLoadFieldsFromYaml.mockReturnValue(
        range(10).map((_, i) => ({
          name: `test_group${i}`,
          type: 'group',
          fields: range(60).map((__, j) => ({
            name: `test_field${i}_${j}`,
            type: 'keyword',
          })),
        }))
      );

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['logs-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no settings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping?.total_fields).toEqual(
        expect.objectContaining({ limit: 10000 })
      );
    });

    it('should override total_fields in settings', () => {
      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        elasticsearch: {
          'index_template.settings': {
            index: {
              mapping: {
                total_fields: {
                  limit: 50000,
                },
              },
            },
          },
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['logs-package.dataset@package'].template;

      if (!('settings' in packageTemplate)) {
        throw new Error('no settings on package template');
      }

      expect(packageTemplate.settings?.index?.mapping?.total_fields).toEqual(
        expect.objectContaining({ limit: 50000 })
      );
    });

    it('should set a runtime field in index_template.mappings', () => {
      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        elasticsearch: {
          'index_template.mappings': {
            runtime: {
              day_of_week: {
                type: 'keyword',
                script: {
                  source:
                    "emit(doc['@timestamp'].value.dayOfWeekEnum.getDisplayName(TextStyle.FULL, Locale.ROOT))",
                },
              },
            },
          },
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['logs-package.dataset@package'].template;

      if (!('mappings' in packageTemplate)) {
        throw new Error('no mappings on package template');
      }

      expect(packageTemplate.mappings?.runtime).toEqual(
        expect.objectContaining({
          day_of_week: {
            type: 'keyword',
            script: {
              source:
                "emit(doc['@timestamp'].value.dayOfWeekEnum.getDisplayName(TextStyle.FULL, Locale.ROOT))",
            },
          },
        })
      );
    });

    it('should set a lifecycle field in index_template if ILM policies are disabled', () => {
      appContextService.start(
        createAppContextStartContractMock({
          internal: { disableILMPolicies: true },
        } as any)
      );

      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        lifecycle: {
          data_retention: '3d',
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['logs-package.dataset@package'].template;

      expect(packageTemplate).toHaveProperty('lifecycle');
      if (!('lifecycle' in packageTemplate)) {
        throw new Error('no lifecycle on package template');
      }

      expect(packageTemplate.lifecycle).toEqual({ data_retention: '3d' });
    });

    it('should not set a lifecycle field in index_template if ILM policies are enabled', () => {
      appContextService.start(
        createAppContextStartContractMock({
          internal: { disableILMPolicies: false },
        } as any)
      );

      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        lifecycle: {
          data_retention: '3d',
        },
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      const packageTemplate = componentTemplates['logs-package.dataset@package'].template;

      expect(packageTemplate).not.toHaveProperty('lifecycle');
    });

    describe('OTel template naming', () => {
      const otelPackageInstallContext = {
        packageInfo: {
          name: 'nginx_otel_integration',
          version: '0.0.1',
          type: 'integration',
          policy_templates: [
            {
              name: 'nginx',
              title: 'Nginx',
              inputs: [{ type: 'otelcol', title: 'otel' }],
            },
          ],
        },
        paths: ['path1'],
        archiveIterator: {},
      } as any as PackageInstallContext;
      const ecsPackageInstallContext = {
        packageInfo: {
          name: 'nginx',
          version: '0.0.1',
          type: 'integration',
          policy_templates: [
            {
              name: 'nginx',
              title: 'Nginx',
              inputs: [{ type: 'logfile', title: 'logs' }],
            },
          ],
        },
        paths: ['path1'],
        archiveIterator: {},
      } as any as PackageInstallContext;

      const buildDataStream = (input: string, extra: Partial<RegistryDataStream> = {}) =>
        ({
          type: 'logs',
          dataset: 'nginx.access',
          title: 'access',
          release: 'ga',
          package: 'nginx',
          path: 'access',
          ingest_pipeline: 'default',
          streams: [{ input, vars: [] }],
          ...extra,
        } as RegistryDataStream);

      beforeEach(() => {
        appContextService.start(
          createAppContextStartContractMock(
            { internal: { disableILMPolicies: false } } as any,
            undefined,
            undefined,
            { enableOtelIntegrations: true } as ExperimentalFeatures
          )
        );
      });

      it('keeps the ECS and OTel templates for the same type and dataset apart', () => {
        const ecs = prepareTemplate({
          packageInstallContext: ecsPackageInstallContext,
          fieldAssetsMap: new Map(),
          dataStream: buildDataStream('logfile'),
          ilmMigrationStatusMap: new Map(),
        });
        const otel = prepareTemplate({
          packageInstallContext: otelPackageInstallContext,
          fieldAssetsMap: new Map(),
          dataStream: buildDataStream('otelcol'),
          ilmMigrationStatusMap: new Map(),
        });

        expect(ecs.indexTemplate.templateName).toBe('logs-nginx.access');
        expect(ecs.indexTemplate.indexTemplate.index_patterns).toEqual(['logs-nginx.access-*']);
        // only OTel templates have an unsuffixed name from older versions to clean up
        expect(ecs.indexTemplate.legacyTemplateName).toBeUndefined();
        expect(otel.indexTemplate.legacyTemplateName).toBe('logs-nginx.access');
        expect(otel.indexTemplate.templateName).toBe('logs-nginx.access.otel');
        expect(otel.indexTemplate.indexTemplate.index_patterns).toEqual([
          'logs-nginx.access.otel-*',
        ]);

        // component templates must not collide either
        expect(Object.keys(ecs.componentTemplates)).toEqual(
          expect.arrayContaining(['logs-nginx.access@package', 'logs-nginx.access@custom'])
        );
        expect(Object.keys(otel.componentTemplates)).toEqual(
          expect.arrayContaining([
            'logs-nginx.access.otel@package',
            'logs-nginx.access.otel@custom',
          ])
        );
        expect(Object.keys(otel.componentTemplates)).not.toContain('logs-nginx.access@package');
        expect(otel.indexTemplate.indexTemplate.composed_of).toEqual(
          expect.arrayContaining([
            'logs-nginx.access.otel@package',
            'logs-nginx.access.otel@custom',
          ])
        );
      });

      it('names a hidden OTel data stream with the suffix and no dot prefix, like its pattern', () => {
        const { indexTemplate } = prepareTemplate({
          packageInstallContext: otelPackageInstallContext,
          fieldAssetsMap: new Map(),
          dataStream: buildDataStream('otelcol', { hidden: true }),
          ilmMigrationStatusMap: new Map(),
        });

        expect(indexTemplate.templateName).toBe('logs-nginx.access.otel');
        expect(indexTemplate.indexTemplate.index_patterns).toEqual(['logs-nginx.access.otel-*']);
        // older versions named it with the dot prefix, which is what has to be cleaned up
        expect(indexTemplate.legacyTemplateName).toBe('.logs-nginx.access');
      });

      it('keeps the unsuffixed name for a hidden ECS data stream', () => {
        const { indexTemplate } = prepareTemplate({
          packageInstallContext: ecsPackageInstallContext,
          fieldAssetsMap: new Map(),
          dataStream: buildDataStream('logfile', { hidden: true }),
          ilmMigrationStatusMap: new Map(),
        });

        expect(indexTemplate.templateName).toBe('.logs-nginx.access');
      });

      it('does not suffix OTel templates when enableOtelIntegrations is off', () => {
        appContextService.start(
          createAppContextStartContractMock(
            { internal: { disableILMPolicies: false } } as any,
            undefined,
            undefined,
            { enableOtelIntegrations: false } as ExperimentalFeatures
          )
        );
        const { indexTemplate } = prepareTemplate({
          packageInstallContext: otelPackageInstallContext,
          fieldAssetsMap: new Map(),
          dataStream: buildDataStream('otelcol'),
          ilmMigrationStatusMap: new Map(),
        });

        expect(indexTemplate.templateName).toBe('logs-nginx.access');
      });

      it.each([['logs-nginx.access.otel'], ['logs-nginx.access']])(
        'applies experimental data stream features keyed by %s',
        async (key) => {
          const packageInstallContext = {
            ...otelPackageInstallContext,
            archiveIterator: createArchiveIteratorFromMap(new Map()),
          } as any as PackageInstallContext;
          const dataStreams = [buildDataStream('otelcol')];
          const [baseline] = await prepareDataStreamTemplates(
            dataStreams,
            packageInstallContext,
            new Map(),
            []
          );
          const [withFeature] = await prepareDataStreamTemplates(
            dataStreams,
            packageInstallContext,
            new Map(),
            [{ data_stream: key, features: { tsdb: true } }]
          );

          expect(JSON.stringify(withFeature.indexTemplate)).not.toEqual(
            JSON.stringify(baseline.indexTemplate)
          );
          expect(withFeature.indexTemplate.templateName).toBe('logs-nginx.access.otel');
        }
      );
    });

    it('should include the correct templates for otel input packages when type is logs', () => {
      const otelInputPackageInstallContext = {
        packageInfo: {
          name: 'otel-input-package',
          version: '0.0.1',
          type: 'input',
          policy_templates: [
            {
              name: 'template1',
              title: 'HTTP Check',
              input: 'otelcol',
              type: 'logs',
              template_path: 'input.yml.hbs',
              vars: [],
            },
          ],
        },
        paths: ['path1'],
        archiveIterator: {},
      } as any as PackageInstallContext;
      appContextService.start(
        createAppContextStartContractMock(
          {
            internal: { disableILMPolicies: false },
          } as any,
          undefined,
          undefined,
          { enableOtelIntegrations: true } as ExperimentalFeatures
        )
      );

      const dataStream = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        lifecycle: {
          data_retention: '3d',
        },
        streams: [
          {
            input: 'otelcol',
            vars: [
              {
                name: 'period',
                type: 'text',
                title: 'Collection Interval',
                multi: false,
                required: true,
                show_user: true,
                default: '1m',
              },
            ],
          },
        ],
      } as RegistryDataStream;

      const { componentTemplates } = prepareTemplate({
        packageInstallContext: otelInputPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(componentTemplates).toStrictEqual({
        'logs-otel@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
        'logs-package.dataset.otel@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
        'logs-package.dataset.otel@package': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            mappings: {
              dynamic_templates: undefined,
              properties: {
                test_dimension: {
                  type: 'keyword',
                },
              },
            },
            settings: {
              index: {
                default_pipeline: 'logs-package.dataset-0.0.1',
                lifecycle: {
                  name: 'logs@lifecycle',
                },
                mapping: {
                  total_fields: {
                    limit: 1000,
                  },
                },
              },
            },
          },
        },
        'logs@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
        'otel-input-package@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
      });
    });

    it('should include the correct templates for otel input packages when type is metrics', () => {
      const otelInputPackageInstallContext = {
        packageInfo: {
          name: 'otel-input-package',
          version: '0.0.1',
          type: 'input',
          policy_templates: [
            {
              name: 'template1',
              title: 'HTTP Check',
              input: 'otelcol',
              type: 'metrics',
              template_path: 'input.yml.hbs',
              vars: [],
            },
          ],
        },
        paths: ['path1'],
        archiveIterator: {},
      } as any as PackageInstallContext;
      appContextService.start(
        createAppContextStartContractMock(
          {
            internal: { disableILMPolicies: false },
          } as any,
          undefined,
          undefined,
          { enableOtelIntegrations: true } as ExperimentalFeatures
        )
      );

      const dataStream = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        lifecycle: {
          data_retention: '3d',
        },
        streams: [
          {
            input: 'otelcol',
            vars: [
              {
                name: 'period',
                type: 'text',
                title: 'Collection Interval',
                multi: false,
                required: true,
                show_user: true,
                default: '1m',
              },
            ],
          },
        ],
      } as RegistryDataStream;

      const { componentTemplates, indexTemplate } = prepareTemplate({
        packageInstallContext: otelInputPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.template.settings).toEqual({
        index: { mode: 'time_series' },
      });

      expect(componentTemplates).toStrictEqual({
        'metrics-otel@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
        'metrics-package.dataset.otel@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
        'metrics-package.dataset.otel@package': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            mappings: {
              dynamic_templates: undefined,
              properties: {
                test_dimension: {
                  type: 'keyword',
                  time_series_dimension: true,
                },
              },
            },
            settings: {
              index: {
                default_pipeline: 'metrics-package.dataset-0.0.1',
                lifecycle: {
                  name: 'metrics@lifecycle',
                },
                mapping: {
                  total_fields: {
                    limit: 1000,
                  },
                },
              },
            },
          },
        },
        'metrics@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
        'otel-input-package@custom': {
          _meta: {
            managed: true,
            managed_by: 'fleet',
            package: {
              name: 'otel-input-package',
            },
          },
          template: {
            settings: {},
          },
        },
      });
    });

    it('should apply .otel index pattern suffix for integration package with named otelcol input (named input case)', () => {
      // This test covers the bug: when a data stream's stream.input references the *name*
      // of an otelcol input (rather than the literal type "otelcol"), Fleet must still
      // recognise it as an OTel data stream and apply the .otel suffix to the index pattern.
      const integrationOtelPackageInstallContext = {
        packageInfo: {
          name: 'good_integration_otel',
          version: '0.0.1',
          type: 'integration',
          policy_templates: [
            {
              name: 'otel',
              title: 'OTel template',
              inputs: [
                { name: 'otel_logs', type: 'otelcol', title: 'OTel Logs', description: '' },
                { name: 'otel_metrics', type: 'otelcol', title: 'OTel Metrics', description: '' },
              ],
            },
          ],
        },
        paths: [],
        archiveIterator: {},
      } as any as PackageInstallContext;

      appContextService.start(
        createAppContextStartContractMock(
          { internal: { disableILMPolicies: false } } as any,
          undefined,
          undefined,
          { enableOtelIntegrations: true } as ExperimentalFeatures
        )
      );

      const dataStream = {
        type: 'logs',
        dataset: 'good_integration_otel.otel_logs',
        title: 'OTel Logs',
        release: 'experimental',
        package: 'good_integration_otel',
        path: 'otel_logs',
        ingest_pipeline: 'default',
        streams: [
          {
            // Named input reference — NOT the literal type 'otelcol'
            input: 'otel_logs',
            title: 'OTel log stream',
          },
        ],
      } as RegistryDataStream;

      const { indexTemplate } = prepareTemplate({
        packageInstallContext: integrationOtelPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      // The index pattern MUST include the .otel suffix
      expect(indexTemplate.indexTemplate.index_patterns).toEqual([
        'logs-good_integration_otel.otel_logs.otel-*',
      ]);
    });

    it('should apply .otel index pattern suffix for a data stream with use_otel_suffix and no streams', () => {
      // Packages that ship only field mappings and ingest pipelines have no streams to derive an
      // otelcol input from, so they opt into OTel asset naming with `use_otel_suffix: true`.
      const useOtelSuffixPackageInstallContext = {
        packageInfo: {
          name: 'good_integration_otel',
          version: '0.0.1',
          type: 'integration',
        },
        paths: [],
        archiveIterator: {},
      } as any as PackageInstallContext;

      appContextService.start(
        createAppContextStartContractMock(
          { internal: { disableILMPolicies: false } } as any,
          undefined,
          undefined,
          { enableOtelIntegrations: true } as ExperimentalFeatures
        )
      );

      const dataStream = {
        type: 'logs',
        dataset: 'good_integration_otel.otel_logs',
        title: 'OTel Logs',
        release: 'experimental',
        package: 'good_integration_otel',
        path: 'otel_logs',
        ingest_pipeline: 'default',
        use_otel_suffix: true,
      } as RegistryDataStream;

      const { indexTemplate, componentTemplates } = prepareTemplate({
        packageInstallContext: useOtelSuffixPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.index_patterns).toEqual([
        'logs-good_integration_otel.otel_logs.otel-*',
      ]);
      // OTel @custom component templates are installed alongside the package ones
      expect(Object.keys(componentTemplates)).toContain('logs-otel@custom');
    });

    it('should NOT apply .otel suffix for use_otel_suffix when enableOtelIntegrations is false', () => {
      const useOtelSuffixPackageInstallContext = {
        packageInfo: {
          name: 'good_integration_otel',
          version: '0.0.1',
          type: 'integration',
        },
        paths: [],
        archiveIterator: {},
      } as any as PackageInstallContext;

      appContextService.start(
        createAppContextStartContractMock(
          { internal: { disableILMPolicies: false } } as any,
          undefined,
          undefined,
          { enableOtelIntegrations: false } as ExperimentalFeatures
        )
      );

      const dataStream = {
        type: 'logs',
        dataset: 'good_integration_otel.otel_logs',
        title: 'OTel Logs',
        release: 'experimental',
        package: 'good_integration_otel',
        path: 'otel_logs',
        ingest_pipeline: 'default',
        use_otel_suffix: true,
      } as RegistryDataStream;

      const { indexTemplate } = prepareTemplate({
        packageInstallContext: useOtelSuffixPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.index_patterns).toEqual([
        'logs-good_integration_otel.otel_logs-*',
      ]);
    });

    it('should NOT apply .otel suffix when enableOtelIntegrations is false, even for named otelcol input', () => {
      const integrationOtelPackageInstallContext = {
        packageInfo: {
          name: 'good_integration_otel',
          version: '0.0.1',
          type: 'integration',
          policy_templates: [
            {
              name: 'otel',
              title: 'OTel template',
              inputs: [{ name: 'otel_logs', type: 'otelcol', title: 'OTel Logs', description: '' }],
            },
          ],
        },
        paths: [],
        archiveIterator: {},
      } as any as PackageInstallContext;

      appContextService.start(
        createAppContextStartContractMock(
          { internal: { disableILMPolicies: false } } as any,
          undefined,
          undefined,
          { enableOtelIntegrations: false } as ExperimentalFeatures
        )
      );

      const dataStream = {
        type: 'logs',
        dataset: 'good_integration_otel.otel_logs',
        title: 'OTel Logs',
        release: 'experimental',
        package: 'good_integration_otel',
        path: 'otel_logs',
        ingest_pipeline: 'default',
        streams: [{ input: 'otel_logs', title: 'OTel log stream' }],
      } as RegistryDataStream;

      const { indexTemplate } = prepareTemplate({
        packageInstallContext: integrationOtelPackageInstallContext,
        fieldAssetsMap: new Map(),
        dataStream,
        ilmMigrationStatusMap: new Map(),
      });

      expect(indexTemplate.indexTemplate.index_patterns).toEqual([
        'logs-good_integration_otel.otel_logs-*',
      ]);
    });
  });

  describe('prepareToInstallTemplates', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      const esClientMock = {
        ilm: {
          getLifecycle: jest.fn().mockImplementation(async (name: string) => ({
            [name]: {
              version: 1,
            },
          })),
        },
      } as any;
      jest.spyOn(appContextService, 'getInternalUserESClient').mockReturnValue(esClientMock);
    });
    it('should not include stack component templates in tracked assets', async () => {
      const dataStreamDatasetIsPrefixUnset = {
        type: 'logs',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
      } as RegistryDataStream;

      const { assetsToAdd } = await prepareToInstallTemplates(
        {
          packageInfo: {
            name: 'package',
            version: '0.0.1',
            data_streams: [dataStreamDatasetIsPrefixUnset],
          },
          archiveIterator: createArchiveIteratorFromMap(new Map()),
        } as PackageInstallContext,
        [],
        []
      );

      expect(assetsToAdd).not.toContainEqual({ id: 'logs@settings', type: 'component_template' });
    });

    it('should not include shared otel component templates in tracked assets', async () => {
      const dataStream = {
        type: 'metrics',
        dataset: 'package.dataset',
        title: 'test data stream',
        release: 'experimental',
        package: 'package',
        path: 'path',
        ingest_pipeline: 'default',
        lifecycle: {
          data_retention: '3d',
        },
        streams: [
          {
            input: 'otelcol',
            vars: [
              {
                name: 'period',
                type: 'text',
                title: 'Collection Interval',
                multi: false,
                required: true,
                show_user: true,
                default: '1m',
              },
            ],
          },
        ],
      } as RegistryDataStream;
      const otelInputPackageInfo = {
        packageInfo: {
          name: 'otel-input-package',
          version: '0.0.1',
          type: 'input',
          policy_templates: [
            {
              name: 'template1',
              title: 'HTTP Check',
              input: 'otelcol',
              type: 'metrics',
              template_path: 'input.yml.hbs',
              vars: [],
            },
          ],
          data_streams: [dataStream],
        },
        paths: ['path1'],
        archiveIterator: createArchiveIteratorFromMap(new Map()),
      } as any as PackageInstallContext;

      const { assetsToAdd } = await prepareToInstallTemplates(otelInputPackageInfo, [], []);

      expect(assetsToAdd).not.toContainEqual({
        id: 'metrics-otel@mappings',
        type: 'component_template',
      });
      // otel templates use new ILMs, doesn't affect migrations
      expect(saveSettings as jest.Mock).not.toHaveBeenCalled();
    });
  });
});
