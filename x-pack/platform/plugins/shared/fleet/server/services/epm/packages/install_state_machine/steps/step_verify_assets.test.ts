/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';

import type { EsAssetReference } from '../../../../../types';
import { ElasticsearchAssetType } from '../../../../../types';
import {
  ConcurrentInstallOperationError,
  PackageAssetsMissingDuringInstallError,
  PackageAssetsVerificationError,
} from '../../../../../errors';
import { appContextService } from '../../../../app_context';
import { verifyEsAssetsExist } from '../../verify_es_assets';
import { getInstallationObject } from '../../get';

import { handleState } from '../state_machine';

import { stepVerifyAssets } from './step_verify_assets';
import { updateLatestExecutedState } from './update_latest_executed_state';

jest.mock('../../verify_es_assets', () => ({
  ...jest.requireActual('../../verify_es_assets'),
  verifyEsAssetsExist: jest.fn(),
}));
jest.mock('../../utils', () => ({
  withPackageSpan: (_label: string, fn: () => unknown) => fn(),
}));
jest.mock('../../get');
jest.mock('../../../../audit_logging');
jest.mock('../../../../app_context', () => ({
  appContextService: { getConfig: jest.fn(), getLogger: jest.fn() },
}));

const mockVerifyEsAssetsExist = verifyEsAssetsExist as jest.MockedFunction<
  typeof verifyEsAssetsExist
>;
const mockGetConfig = appContextService.getConfig as jest.Mock;

const pipeline = (id: string): EsAssetReference => ({
  type: ElasticsearchAssetType.ingestPipeline,
  id,
});
const key = (ref: EsAssetReference) => `${ref.type}:${ref.id}`;

describe('stepVerifyAssets', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const logger = loggingSystemMock.createLogger();

  const currentRefs = [
    pipeline('logs-endpoint.actions-9.6.1'),
    pipeline('logs-endpoint.file-9.6.1'),
  ];
  const staleRefs = [
    pipeline('logs-endpoint.actions-9.3.1'),
    pipeline('logs-endpoint.file-9.3.1'),
    pipeline('logs-endpoint.actions-9.4.0'),
  ];

  // Simulates which assets do not exist in ES
  const mockMissingInEs = (missing: EsAssetReference[]) => {
    const missingKeys = new Set(missing.map(key));
    mockVerifyEsAssetsExist.mockImplementation(async (_es, refs) =>
      refs.filter((ref) => missingKeys.has(key(ref)))
    );
  };

  const baseContext = (overrides: Record<string, unknown> = {}) =>
    ({
      esClient,
      logger,
      installType: 'update',
      esReferences: [...currentRefs, ...staleRefs],
      preInstallMissingEsRefs: new Set(staleRefs.map(key)),
      ...overrides,
    }) as any;

  beforeEach(() => {
    jest.resetAllMocks();
    mockGetConfig.mockReturnValue({ internal: {} });
    jest.mocked(appContextService.getLogger).mockReturnValue(logger);
  });

  it('completes when all assets are present', async () => {
    mockMissingInEs([]);

    await expect(stepVerifyAssets(baseContext())).resolves.toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('defaults to enforce and fails for an asset that went missing during the install', async () => {
    mockMissingInEs([currentRefs[0]]);

    await expect(stepVerifyAssets(baseContext())).rejects.toThrow(
      PackageAssetsMissingDuringInstallError
    );
    await expect(stepVerifyAssets(baseContext())).rejects.toThrow(PackageAssetsVerificationError);
    await expect(stepVerifyAssets(baseContext())).rejects.toMatchObject({
      meta: [currentRefs[0]],
    });
  });

  it('only warns for stale references of several older versions missing before the install', async () => {
    mockMissingInEs(staleRefs);

    await expect(stepVerifyAssets(baseContext())).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('3 ES asset(s) were already missing before the installation')
    );
  });

  it('re-checks refs missing before the install only once, and the others with retries', async () => {
    mockMissingInEs(staleRefs);

    await stepVerifyAssets(baseContext());

    expect(mockVerifyEsAssetsExist).toHaveBeenCalledWith(esClient, currentRefs, logger);
    expect(mockVerifyEsAssetsExist).toHaveBeenCalledWith(esClient, staleRefs, logger, {
      maxAttempts: 1,
    });
  });

  it('fails for a new ref that was not in installed_es before the install', async () => {
    const newRef = pipeline('logs-endpoint.new-9.6.1');
    mockMissingInEs([...staleRefs, newRef]);

    await expect(
      stepVerifyAssets(baseContext({ esReferences: [...currentRefs, ...staleRefs, newRef] }))
    ).rejects.toMatchObject({ meta: [newRef] });
  });

  it('fails a fresh install (empty baseline) with a missing asset', async () => {
    mockMissingInEs([currentRefs[1]]);

    await expect(
      stepVerifyAssets(
        baseContext({
          installType: 'install',
          esReferences: currentRefs,
          preInstallMissingEsRefs: new Set(),
        })
      )
    ).rejects.toThrow(PackageAssetsVerificationError);
  });

  it('only warns when there is no pre-install baseline (resume at verify_assets or pre-check error)', async () => {
    mockMissingInEs([currentRefs[0], ...staleRefs]);

    await expect(
      stepVerifyAssets(baseContext({ preInstallMissingEsRefs: undefined }))
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('4 ES asset(s) missing after installation')
    );
  });

  it('only warns for a rollback', async () => {
    mockMissingInEs([currentRefs[0]]);

    await expect(
      stepVerifyAssets(baseContext({ installType: 'rollback' }))
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      'stepVerifyAssets: 1 ES asset(s) missing after installation: ingest_pipeline/logs-endpoint.actions-9.6.1'
    );
  });

  it('only warns when skipAssetVerification is set', async () => {
    mockMissingInEs([currentRefs[0]]);

    await expect(
      stepVerifyAssets(baseContext({ skipAssetVerification: true }))
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('1 ES asset(s) missing after installation')
    );
  });

  it('only warns when xpack.fleet.internal.assetVerification is warn', async () => {
    mockGetConfig.mockReturnValue({ internal: { assetVerification: 'warn' } });
    mockMissingInEs([currentRefs[0]]);

    await expect(stepVerifyAssets(baseContext())).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('skips verification when xpack.fleet.internal.assetVerification is off', async () => {
    mockGetConfig.mockReturnValue({ internal: { assetVerification: 'off' } });

    await expect(stepVerifyAssets(baseContext())).resolves.toBeUndefined();
    expect(mockVerifyEsAssetsExist).not.toHaveBeenCalled();
  });

  it('does not modify the esReferences', async () => {
    mockMissingInEs(staleRefs);
    const context = baseContext();
    const before = [...context.esReferences];

    await stepVerifyAssets(context);

    expect(context.esReferences).toEqual(before);
  });

  it('reads esReferences from context.installedPkg when context.esReferences is absent', async () => {
    mockMissingInEs([]);

    await stepVerifyAssets(
      baseContext({
        esReferences: undefined,
        preInstallMissingEsRefs: new Set(),
        installedPkg: { attributes: { installed_es: currentRefs } },
      })
    );

    expect(mockVerifyEsAssetsExist).toHaveBeenCalledWith(esClient, currentRefs, logger);
  });

  describe('when another installation of the package started meanwhile', () => {
    const installStartedAt = '2026-01-01T00:00:00.000Z';
    const concurrentContext = () =>
      baseContext({
        installStartedAt,
        savedObjectsClient: {},
        packageInstallContext: { packageInfo: { name: 'endpoint', version: '9.6.1' } },
      });

    it('stops without failing when the installation was restarted by another install', async () => {
      mockMissingInEs([currentRefs[0]]);
      jest.mocked(getInstallationObject).mockResolvedValue({
        attributes: { install_started_at: '2026-01-01T00:00:05.000Z' },
      } as any);

      await expect(stepVerifyAssets(concurrentContext())).rejects.toThrow(
        ConcurrentInstallOperationError
      );
    });

    it('does not write the latest executed state over the newer installation', async () => {
      mockMissingInEs([currentRefs[0]]);
      jest.mocked(getInstallationObject).mockResolvedValue({
        attributes: { install_started_at: '2026-01-01T00:00:05.000Z' },
      } as any);
      const savedObjectsClient = { update: jest.fn() };
      const context = { ...concurrentContext(), savedObjectsClient };

      await expect(
        handleState(
          'verify_assets',
          {
            context,
            states: {
              verify_assets: {
                onTransition: stepVerifyAssets,
                onPostTransition: updateLatestExecutedState,
                nextState: 'end',
              },
            },
          },
          context
        )
      ).rejects.toThrow(ConcurrentInstallOperationError);
      expect(savedObjectsClient.update).not.toHaveBeenCalled();
    });

    it('stops a displaced installation in warn mode too, so it does not save its state', async () => {
      mockMissingInEs([currentRefs[0]]);
      jest.mocked(getInstallationObject).mockResolvedValue({
        attributes: { install_started_at: '2026-01-01T00:00:05.000Z' },
      } as any);

      await expect(
        stepVerifyAssets({ ...concurrentContext(), skipAssetVerification: true })
      ).rejects.toThrow(ConcurrentInstallOperationError);
    });

    it('continues when the installation was displaced but no asset is missing', async () => {
      mockMissingInEs([]);

      await expect(stepVerifyAssets(concurrentContext())).resolves.toBeUndefined();
      expect(getInstallationObject).not.toHaveBeenCalled();
    });

    it('only warns when this installation restarted one that was still in progress', async () => {
      mockMissingInEs([currentRefs[0]]);
      jest.mocked(getInstallationObject).mockResolvedValue({
        attributes: { install_started_at: installStartedAt },
      } as any);

      await expect(
        stepVerifyAssets({ ...concurrentContext(), restartedRunningInstall: true })
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('restarted one that was still in progress')
      );
    });

    it('fails when the installation is still the one this install started', async () => {
      mockMissingInEs([currentRefs[0]]);
      jest.mocked(getInstallationObject).mockResolvedValue({
        attributes: { install_started_at: installStartedAt },
      } as any);

      await expect(stepVerifyAssets(concurrentContext())).rejects.toThrow(
        PackageAssetsMissingDuringInstallError
      );
    });

    it('fails when the installation cannot be read', async () => {
      mockMissingInEs([currentRefs[0]]);
      jest.mocked(getInstallationObject).mockRejectedValue(new Error('so error'));

      await expect(stepVerifyAssets(concurrentContext())).rejects.toThrow(
        PackageAssetsMissingDuringInstallError
      );
    });
  });

  it('skips verification when there are no refs', async () => {
    await stepVerifyAssets(baseContext({ esReferences: [] }));

    expect(mockVerifyEsAssetsExist).not.toHaveBeenCalled();
  });
});
