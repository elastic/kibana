/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';

import { createPackageInfoMock } from '../../../../common/mocks';
import type { PackageInfo } from '../../../types';
import { PACKAGES_SAVED_OBJECT_TYPE } from '../../../constants';
import * as templateModule from '../elasticsearch/template/template';

import { getInstallationObject, getInstalledPackageInfoForRecovery, getPackageInfo } from './get';
import { handleNamespaceTemplateRestoreAfterPackageInstall } from './namespace_datastream_templates';
import { fetchIndexTemplate } from './namespace_template_utils';
import { setLogsdbColumnarChoice } from './update_logsdb_columnar';

jest.mock('../../audit_logging', () => ({
  auditLoggingService: { writeCustomSoAuditLog: jest.fn() },
}));
jest.mock('./get');
jest.mock('./namespace_datastream_templates', () => ({
  handleNamespaceTemplateRestoreAfterPackageInstall: jest.fn(),
}));
jest.mock('./namespace_template_utils', () => ({
  fetchIndexTemplate: jest.fn(),
  isOtelDataStream: (stream: { use_otel_suffix?: boolean }) => stream.use_otel_suffix === true,
}));

const savedObjectsClient = savedObjectsClientMock.create();
const esClient = elasticsearchServiceMock.createElasticsearchClient();
const logger = loggerMock.create();

const installation = (attributes: Record<string, unknown> = {}) =>
  ({
    id: 'pkg',
    type: PACKAGES_SAVED_OBJECT_TYPE,
    attributes: {
      name: 'pkg',
      version: '1.0.0',
      installed_es: [
        {
          id: 'logs-custom.ds',
          type: 'index_template',
          customDataStreamOriginDataset: 'pkg.ds',
          customDataStreamOriginType: 'logs',
        },
        {
          id: 'metrics-custom.ds',
          type: 'index_template',
          customDataStreamOriginDataset: 'pkg.metrics',
          customDataStreamOriginType: 'metrics',
        },
      ],
      ...attributes,
    },
  }) as any;

const packageInfo = (errorReadiness?: 'unsupported'): PackageInfo => ({
  ...createPackageInfoMock(),
  name: 'pkg',
  version: '1.0.0',
  elasticsearch: { logsdb_columnar: 'opt_in' },
  policy_templates: [],
  data_streams: [
    { type: 'logs', dataset: 'pkg.ds', path: 'ds', title: 'Logs', package: 'pkg', release: 'ga' },
    {
      type: 'logs',
      dataset: 'pkg.error',
      path: 'error',
      package: 'pkg',
      release: 'ga',
      title: 'Errors',
      elasticsearch: errorReadiness ? { logsdb_columnar: errorReadiness } : {},
    },
    {
      type: 'metrics',
      dataset: 'pkg.metrics',
      path: 'metrics',
      title: 'Metrics',
      package: 'pkg',
      release: 'ga',
    },
  ],
});

const indexTemplate = (index: Record<string, unknown>) => ({
  index_patterns: ['logs-x-*'],
  composed_of: [],
  template: { settings: { index } },
});

const setChoice = (enabled: boolean) =>
  setLogsdbColumnarChoice({ savedObjectsClient, esClient, logger, pkgName: 'pkg', enabled });

const writtenModes = () =>
  esClient.indices.putIndexTemplate.mock.calls.map(([params]: any) => [
    params.name,
    params.template.settings.index,
  ]);

beforeEach(() => {
  jest.clearAllMocks();
  esClient.indices.putIndexTemplate.mockReset();
  savedObjectsClient.update.mockReset();
  jest.mocked(getInstallationObject).mockResolvedValue(installation());
  jest.mocked(getPackageInfo).mockResolvedValue(packageInfo());
  jest
    .mocked(fetchIndexTemplate)
    .mockImplementation(async () => indexTemplate({ lifecycle: { name: 'logs' } }) as any);
  jest.mocked(handleNamespaceTemplateRestoreAfterPackageInstall).mockResolvedValue(undefined);
  jest.spyOn(templateModule, 'updateCurrentWriteIndices').mockResolvedValue(undefined);
});

describe('setLogsdbColumnarChoice', () => {
  it('turns the mode on for the logs data streams and their custom datasets, then rolls over', async () => {
    await expect(setChoice(true)).resolves.toEqual({ changed: true });

    expect(writtenModes()).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
      ['logs-pkg.error', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
      ['logs-custom.ds', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
    ]);
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledTimes(1);
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledWith(
      expect.objectContaining({ strict: true })
    );
    expect(savedObjectsClient.update).toHaveBeenCalledWith(PACKAGES_SAVED_OBJECT_TYPE, 'pkg', {
      logsdb_columnar_enabled: true,
    });
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledWith(
      esClient,
      logger,
      expect.any(Array),
      { reconcileColumnarOnly: true }
    );
  });

  it('uses the installed OTel template name and skips fixed streams', async () => {
    const info = packageInfo();
    const [logs, fixed] = info.data_streams ?? [];
    const otel = { ...logs, use_otel_suffix: true };
    const templateName = templateModule.generateTemplateName(otel);
    expect(templateName).toBe('logs-pkg.ds');
    expect(templateModule.generateTemplateIndexPattern(otel, true)).toBe('logs-pkg.ds.otel-*');
    jest.mocked(getPackageInfo).mockResolvedValue({
      ...info,
      data_streams: [otel, { ...fixed, elasticsearch: { index_mode: 'time_series' } }],
    });
    await setChoice(true);
    expect(writtenModes().map(([name]) => name)).toEqual([templateName, 'logs-custom.ds']);
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledWith(
      expect.objectContaining({ dataStreams: [otel], columnarChange: true })
    );
  });

  it('turns the mode off and keeps the other index settings', async () => {
    jest
      .mocked(getInstallationObject)
      .mockResolvedValue(installation({ logsdb_columnar_enabled: true }));
    jest
      .mocked(fetchIndexTemplate)
      .mockImplementation(
        async () => indexTemplate({ lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }) as any
      );

    await setChoice(false);

    expect(writtenModes()[0]).toEqual(['logs-pkg.ds', { lifecycle: { name: 'logs' } }]);
  });

  it('rechecks the writer without rewriting matching templates or the choice', async () => {
    jest.mocked(getInstallationObject).mockResolvedValue(
      installation({
        logsdb_columnar_enabled: true,
        namespace_customization_enabled_for: ['production'],
      })
    );
    jest
      .mocked(fetchIndexTemplate)
      .mockImplementation(
        async () => indexTemplate({ lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }) as any
      );

    await expect(setChoice(true)).resolves.toEqual({ changed: false });
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledWith(
      expect.objectContaining({ strict: false })
    );
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledWith(
      esClient,
      logger,
      expect.arrayContaining([
        expect.objectContaining({ templateName: 'logs-pkg.ds' }),
        expect.objectContaining({ templateName: 'logs-pkg.error' }),
        expect.objectContaining({ templateName: 'logs-custom.ds' }),
      ]),
      { reconcileColumnarOnly: true }
    );

    jest.mocked(handleNamespaceTemplateRestoreAfterPackageInstall).mockClear();
    jest.mocked(getInstalledPackageInfoForRecovery).mockResolvedValue(packageInfo());
    await expect(
      setLogsdbColumnarChoice({
        savedObjectsClient,
        esClient,
        logger,
        pkgName: 'pkg',
        enabled: true,
        installation: installation({
          logsdb_columnar_enabled: true,
          namespace_customization_enabled_for: ['production'],
        }),
        reconcileOnly: true,
      })
    ).resolves.toEqual({ changed: false });
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledWith(
      expect.objectContaining({ strict: true })
    );
  });

  it('guards the persisted choice with the saved object version and rejects mid-update upgrades', async () => {
    const current = { ...installation(), version: 'v1' };
    jest.mocked(getInstallationObject).mockResolvedValueOnce(current);
    await expect(setChoice(true)).resolves.toEqual({ changed: true });
    expect(savedObjectsClient.update).toHaveBeenCalledWith(
      PACKAGES_SAVED_OBJECT_TYPE,
      'pkg',
      { logsdb_columnar_enabled: true },
      { version: 'v1' }
    );

    savedObjectsClient.update.mockReset();
    const withNs = {
      ...installation({
        install_status: 'installed',
        install_started_at: 't1',
        namespace_customization_enabled_for: ['production'],
      }),
      version: 'v1',
    };
    const upgrading = {
      ...installation({
        install_status: 'installing',
        install_started_at: new Date().toISOString(),
        namespace_customization_enabled_for: ['production'],
      }),
      version: 'v2',
    };
    jest
      .mocked(getInstallationObject)
      .mockResolvedValueOnce(withNs)
      .mockResolvedValueOnce(upgrading)
      .mockResolvedValueOnce(upgrading);

    await expect(setChoice(true)).rejects.toMatchObject({ statusCode: 409 });
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('reconciles drifted index templates when the stored choice already matches', async () => {
    jest
      .mocked(getInstallationObject)
      .mockResolvedValue(installation({ logsdb_columnar_enabled: true }));
    jest
      .mocked(fetchIndexTemplate)
      .mockImplementation(async (_esClient, name) =>
        name === 'logs-pkg.error'
          ? (indexTemplate({ lifecycle: { name: 'logs' } }) as any)
          : (indexTemplate({ lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }) as any)
      );

    await expect(setChoice(true)).resolves.toEqual({ changed: true });
    expect(writtenModes()).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
      ['logs-pkg.error', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
      ['logs-custom.ds', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
    ]);
  });

  it('skips logs data streams with a fixed index_mode when turning columnar on or off', async () => {
    jest.mocked(getPackageInfo).mockResolvedValue({
      ...packageInfo(),
      data_streams: [
        { type: 'logs', dataset: 'pkg.ds', path: 'ds' },
        {
          type: 'logs',
          dataset: 'pkg.ts_logs',
          path: 'ts_logs',
          elasticsearch: { index_mode: 'time_series' },
        },
      ],
    } as any);

    await expect(setChoice(true)).resolves.toEqual({ changed: true });
    expect(writtenModes()).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
      ['logs-custom.ds', { lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }],
    ]);

    esClient.indices.putIndexTemplate.mockClear();
    jest
      .mocked(getInstallationObject)
      .mockResolvedValue(installation({ logsdb_columnar_enabled: true }));
    jest
      .mocked(fetchIndexTemplate)
      .mockImplementation(
        async () => indexTemplate({ lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }) as any
      );

    await expect(setChoice(false)).resolves.toEqual({ changed: true });
    expect(writtenModes()).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' } }],
      ['logs-custom.ds', { lifecycle: { name: 'logs' } }],
    ]);
  });

  it('refuses to turn it on unless every logs data stream is ready', async () => {
    jest.mocked(getPackageInfo).mockResolvedValue(packageInfo('unsupported'));

    await expect(setChoice(true)).rejects.toThrow(
      'pkg can only use the logsdb_columnar index mode when all its logs data streams are ready for it; not ready: pkg.error'
    );
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('puts all attempted index templates back and stores nothing when one fails', async () => {
    esClient.indices.putIndexTemplate
      .mockResolvedValueOnce({ acknowledged: true })
      .mockRejectedValueOnce(new Error('rejected'));

    await expect(setChoice(true)).rejects.toThrow('rejected');

    expect(writtenModes().slice(-2)).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' } }],
      ['logs-pkg.error', { lifecycle: { name: 'logs' } }],
    ]);
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledWith(
      esClient,
      logger,
      expect.any(Array),
      { reconcileColumnarOnly: true }
    );
  });

  it('keeps the forward templates when the choice was committed before a timeout', async () => {
    jest
      .mocked(getInstallationObject)
      .mockResolvedValueOnce(installation({ logsdb_columnar_enabled: false }))
      .mockResolvedValueOnce(installation({ logsdb_columnar_enabled: true }));
    savedObjectsClient.update.mockRejectedValueOnce(new Error('response lost'));

    await expect(setChoice(true)).rejects.toThrow('response lost');
    expect(writtenModes()).toHaveLength(3);
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledTimes(1);
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledTimes(1);
  });

  it('defers rollback and preserves the original failure when readback also fails', async () => {
    jest
      .mocked(getInstallationObject)
      .mockResolvedValueOnce(installation())
      .mockRejectedValueOnce(new Error('read failed'));
    savedObjectsClient.update.mockRejectedValueOnce(new Error('write failed'));

    await expect(setChoice(true)).rejects.toThrow('write failed');
    expect(writtenModes()).toHaveLength(3);
  });

  it.each([
    { install_status: 'installing' },
    { install_started_at: 'later' },
    { version: '2.0.0' },
  ])('does not roll templates back across an installation change %p', async (transition) => {
    const initial = {
      install_status: 'installed',
      install_started_at: 't1',
      logsdb_columnar_enabled: false,
    };
    jest
      .mocked(getInstallationObject)
      .mockResolvedValueOnce(installation(initial))
      .mockResolvedValueOnce(installation({ ...initial, ...transition }));
    savedObjectsClient.update.mockRejectedValueOnce(new Error('lost response'));

    await expect(setChoice(true)).rejects.toThrow('lost response');
    expect(writtenModes()).toHaveLength(3);
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledTimes(1);
  });

  it('tells beforeMutation whether the call can persist a choice', async () => {
    const beforeMutation = jest.fn().mockResolvedValue(undefined);
    const run = (enabled: boolean) =>
      setLogsdbColumnarChoice({
        savedObjectsClient,
        esClient,
        logger,
        pkgName: 'pkg',
        enabled,
        beforeMutation,
      });

    // Repeating the stored choice with matching templates saves nothing.
    jest
      .mocked(getInstallationObject)
      .mockResolvedValue(installation({ logsdb_columnar_enabled: true }));
    jest
      .mocked(fetchIndexTemplate)
      .mockImplementation(
        async () => indexTemplate({ lifecycle: { name: 'logs' }, mode: 'logsdb_columnar' }) as any
      );
    await expect(run(true)).resolves.toEqual({ changed: false });
    expect(beforeMutation).toHaveBeenLastCalledWith(expect.anything(), { persistsChoice: false });

    // A change persists the choice.
    await expect(run(false)).resolves.toEqual({ changed: true });
    expect(beforeMutation).toHaveBeenLastCalledWith(expect.anything(), { persistsChoice: true });
  });

  it('treats a missing saved choice as off', async () => {
    const beforeMutation = jest.fn().mockResolvedValue(undefined);
    jest.mocked(getInstallationObject).mockResolvedValue(installation());
    jest
      .mocked(fetchIndexTemplate)
      .mockImplementation(async () => indexTemplate({ lifecycle: { name: 'logs' } }) as any);

    await expect(
      setLogsdbColumnarChoice({
        savedObjectsClient,
        esClient,
        logger,
        pkgName: 'pkg',
        enabled: false,
        beforeMutation,
      })
    ).resolves.toEqual({ changed: false });
    expect(beforeMutation).toHaveBeenLastCalledWith(expect.anything(), { persistsChoice: false });
    expect(writtenModes()).toHaveLength(0);
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('fails before the first mutation if durable scheduling fails', async () => {
    await expect(
      setLogsdbColumnarChoice({
        savedObjectsClient,
        esClient,
        logger,
        pkgName: 'pkg',
        enabled: true,
        beforeMutation: async () => {
          throw new Error('queue unavailable');
        },
      })
    ).rejects.toThrow('queue unavailable');
    expect(writtenModes()).toHaveLength(0);
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('repairs drift without persisting the worker snapshot', async () => {
    jest.mocked(getInstalledPackageInfoForRecovery).mockResolvedValue(packageInfo());
    await setLogsdbColumnarChoice({
      savedObjectsClient,
      esClient,
      logger,
      pkgName: 'pkg',
      enabled: true,
      installation: installation({ logsdb_columnar_enabled: true }),
      reconcileOnly: true,
    });
    expect(getPackageInfo).not.toHaveBeenCalled();
    expect(writtenModes()).toHaveLength(3);
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('keeps a saved opt-in but restores fallback when a sibling is unsupported', async () => {
    jest.mocked(getInstalledPackageInfoForRecovery).mockResolvedValue(packageInfo('unsupported'));
    jest.mocked(fetchIndexTemplate).mockResolvedValue({
      index_patterns: ['logs-pkg.*-*'],
      priority: 200,
      data_stream: {},
      _meta: {},
      composed_of: [],
      template: { settings: { index: { mode: 'logsdb_columnar' } }, mappings: {} },
    });
    await setLogsdbColumnarChoice({
      savedObjectsClient,
      esClient,
      logger,
      pkgName: 'pkg',
      enabled: true,
      installation: installation({ logsdb_columnar_enabled: true }),
      reconcileOnly: true,
    });
    expect(writtenModes()).toEqual([
      ['logs-pkg.ds', {}],
      ['logs-pkg.error', {}],
      ['logs-custom.ds', {}],
    ]);
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('puts the index templates back and reconciles write indices when the choice cannot be stored', async () => {
    savedObjectsClient.update.mockRejectedValueOnce(new Error('write blocked'));

    await expect(setChoice(true)).rejects.toThrow('write blocked');

    expect(writtenModes().slice(-3)).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' } }],
      ['logs-pkg.error', { lifecycle: { name: 'logs' } }],
      ['logs-custom.ds', { lifecycle: { name: 'logs' } }],
    ]);
    // Once to follow the change, once to follow the restored templates.
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledTimes(2);
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledTimes(2);
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenLastCalledWith(
      esClient,
      logger,
      expect.arrayContaining([
        expect.objectContaining({
          templateName: 'logs-pkg.ds',
          indexTemplate: expect.objectContaining({
            template: { settings: { index: { lifecycle: { name: 'logs' } } } },
          }),
        }),
      ]),
      { reconcileColumnarOnly: true }
    );
  });

  it('puts the index templates back and stores nothing when a namespace template is rejected', async () => {
    jest
      .mocked(handleNamespaceTemplateRestoreAfterPackageInstall)
      .mockRejectedValueOnce(new Error('namespace template rejected'));

    await expect(setChoice(true)).rejects.toThrow('namespace template rejected');

    expect(writtenModes().slice(-3)).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' } }],
      ['logs-pkg.error', { lifecycle: { name: 'logs' } }],
      ['logs-custom.ds', { lifecycle: { name: 'logs' } }],
    ]);
    // Strict on the way forward, best effort when putting the namespace templates back.
    expect(
      jest
        .mocked(handleNamespaceTemplateRestoreAfterPackageInstall)
        .mock.calls.map(([args]) => args.strict)
    ).toEqual([true, false]);
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledWith(
      esClient,
      logger,
      expect.any(Array),
      { reconcileColumnarOnly: true }
    );
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('puts the index templates back and reconciles write indices when the write indices cannot be updated', async () => {
    jest
      .mocked(templateModule.updateCurrentWriteIndices)
      .mockRejectedValueOnce(new Error('lifecycle update failed'));

    await expect(setChoice(true)).rejects.toThrow('lifecycle update failed');

    expect(writtenModes().slice(-3)).toEqual([
      ['logs-pkg.ds', { lifecycle: { name: 'logs' } }],
      ['logs-pkg.error', { lifecycle: { name: 'logs' } }],
      ['logs-custom.ds', { lifecycle: { name: 'logs' } }],
    ]);
    expect(handleNamespaceTemplateRestoreAfterPackageInstall).toHaveBeenCalledTimes(2);
    expect(templateModule.updateCurrentWriteIndices).toHaveBeenCalledTimes(2);
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('refuses with 409 and changes nothing when an index template is missing', async () => {
    jest
      .mocked(fetchIndexTemplate)
      .mockImplementation(async (_esClient, name) =>
        name === 'logs-pkg.error' ? undefined : (indexTemplate({}) as any)
      );

    const error = await setChoice(true).catch((err) => err);
    expect(error.message).toBe(
      'Could not change the logsdb_columnar index mode of pkg: missing index templates logs-pkg.error. Reinstall the package to restore them, then try again.'
    );
    expect(error.statusCode).toBe(409);
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });

  it('throws when the package is not installed', async () => {
    jest.mocked(getInstallationObject).mockResolvedValue(undefined);

    await expect(setChoice(true)).rejects.toThrow('pkg is not installed');
  });

  it('rejects a user toggle with 409 while an installation or upgrade is in progress', async () => {
    jest.mocked(getInstallationObject).mockResolvedValue(
      installation({
        install_status: 'installing',
        install_started_at: new Date(Date.now() - 1_000).toISOString(),
      })
    );

    const error = await setChoice(true).catch((err) => err);
    expect(error.statusCode).toBe(409);
    expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    expect(savedObjectsClient.update).not.toHaveBeenCalled();
  });
});
