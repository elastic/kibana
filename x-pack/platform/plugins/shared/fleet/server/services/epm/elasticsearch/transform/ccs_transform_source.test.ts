/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';

import { appContextService } from '../../../app_context';
import { createAppContextStartContractMock } from '../../../../mocks';
import { agentPolicyService } from '../../../agent_policy';

import { removeUnusedRemoteClusterSourceIndices } from './ccs_transform_source';

const isPackageUsingRemoteElasticsearchOutputMock = jest.spyOn(
  agentPolicyService,
  'isPackageUsingRemoteElasticsearchOutput'
);

describe('removeUnusedRemoteClusterSourceIndices', () => {
  type TransformArg = Parameters<typeof removeUnusedRemoteClusterSourceIndices>[0];
  let logger: ReturnType<typeof loggerMock.create>;

  const localIndex = 'metrics-endpoint.metadata_current_default*';
  const remoteIndex = '*:metrics-endpoint.metadata_current_default*';
  const sourceWithRemote = [localIndex, remoteIndex, '.fleet-agents*'];
  // What Fleet sets on every transform before installing it
  const fleetMeta = { managed_by: 'fleet', managed: true, package: { name: 'endpoint' } };

  const buildTransform = (index: string | string[]): TransformArg =>
    ({
      installationName: 'endpoint.metadata_united-default-9.5.0-prerelease.1',
      content: { source: { index }, _meta: { ...fleetMeta } },
    }) as unknown as TransformArg;

  beforeEach(() => {
    logger = loggerMock.create();
    isPackageUsingRemoteElasticsearchOutputMock.mockResolvedValue(false);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('on serverless', () => {
    beforeEach(() => {
      appContextService.start(createAppContextStartContractMock({}, true));
    });

    it('strips remote entries without checking outputs, records and logs them', async () => {
      isPackageUsingRemoteElasticsearchOutputMock.mockResolvedValue(true);
      const transform = buildTransform([...sourceWithRemote]);

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content.source?.index).toEqual([localIndex, '.fleet-agents*']);
      expect(transform.content._meta).toEqual({
        ...fleetMeta,
        fleet_removed_remote_source_indices: [remoteIndex],
      });
      expect(isPackageUsingRemoteElasticsearchOutputMock).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining(remoteIndex));
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Serverless'));
    });

    it('leaves a source made up solely of remote entries untouched', async () => {
      const transform = buildTransform([remoteIndex]);

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content.source?.index).toEqual([remoteIndex]);
      expect(transform.content._meta).toEqual(fleetMeta);
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('does nothing when the transform content has no source index', async () => {
      const transform = {
        installationName: 'endpoint.metadata_united-default-9.5.0-prerelease.1',
        content: { _meta: { ...fleetMeta } },
      } as unknown as TransformArg;

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content).toEqual({ _meta: fleetMeta });
      expect(logger.info).not.toHaveBeenCalled();
    });
  });

  describe('on stateful', () => {
    beforeEach(() => {
      appContextService.start(createAppContextStartContractMock());
    });

    it('strips remote entries and records them in _meta when no Defend policy uses a remote ES output', async () => {
      const transform = buildTransform([...sourceWithRemote]);

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(isPackageUsingRemoteElasticsearchOutputMock).toHaveBeenCalledWith('endpoint');
      expect(transform.content.source?.index).toEqual([localIndex, '.fleet-agents*']);
      expect(transform.content._meta).toEqual({
        ...fleetMeta,
        fleet_removed_remote_source_indices: [remoteIndex],
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('no Elastic Defend policy uses a remote Elasticsearch output')
      );
    });

    it('keeps remote entries when a Defend policy uses a remote ES output', async () => {
      isPackageUsingRemoteElasticsearchOutputMock.mockResolvedValue(true);
      const transform = buildTransform([...sourceWithRemote]);

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content.source?.index).toEqual(sourceWithRemote);
      expect(transform.content._meta).toEqual(fleetMeta);
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('strips remote entries and logs the failed check as the reason when the output check throws', async () => {
      isPackageUsingRemoteElasticsearchOutputMock.mockRejectedValue(new Error('boom'));
      const transform = buildTransform([...sourceWithRemote]);

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining(
          'the check for an Elastic Defend policy using a remote Elasticsearch output failed'
        )
      );
      expect(logger.info).not.toHaveBeenCalledWith(
        expect.stringContaining('no Elastic Defend policy uses a remote Elasticsearch output')
      );
      expect(transform.content.source?.index).toEqual([localIndex, '.fleet-agents*']);
      expect(transform.content._meta).toEqual({
        ...fleetMeta,
        fleet_removed_remote_source_indices: [remoteIndex],
      });
    });

    it('does not touch the metadata_united transform of another package', async () => {
      const transform = {
        installationName: 'my_endpoint.metadata_united-default-1.0.0',
        content: {
          source: { index: [...sourceWithRemote] },
          _meta: { ...fleetMeta, package: { name: 'my_endpoint' } },
        },
      } as unknown as TransformArg;

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content.source?.index).toEqual(sourceWithRemote);
      expect(transform.content._meta).toEqual({ ...fleetMeta, package: { name: 'my_endpoint' } });
      expect(isPackageUsingRemoteElasticsearchOutputMock).not.toHaveBeenCalled();
    });

    it('does not touch transforms other than the Defend metadata_united transform', async () => {
      const transform = {
        installationName: 'some_package.some_other_transform-default-1.0.0',
        content: { source: { index: ['metrics-foo-*', '*:metrics-foo-*'] } },
      } as unknown as TransformArg;

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content.source?.index).toEqual(['metrics-foo-*', '*:metrics-foo-*']);
      expect(transform.content._meta).toBeUndefined();
      expect(isPackageUsingRemoteElasticsearchOutputMock).not.toHaveBeenCalled();
    });

    it.each([
      ['an array', [localIndex, '.fleet-agents*']],
      ['a single string', localIndex],
    ])('skips the output check when %s source has no remote entry', async (_, index) => {
      const transform = buildTransform(index);

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content.source?.index).toEqual(index);
      expect(transform.content._meta).toEqual(fleetMeta);
      expect(isPackageUsingRemoteElasticsearchOutputMock).not.toHaveBeenCalled();
    });

    it('leaves a source made up solely of remote entries untouched', async () => {
      const transform = buildTransform([remoteIndex]);

      await removeUnusedRemoteClusterSourceIndices(transform, logger);

      expect(transform.content.source?.index).toEqual([remoteIndex]);
      expect(transform.content._meta).toEqual(fleetMeta);
      expect(isPackageUsingRemoteElasticsearchOutputMock).not.toHaveBeenCalled();
    });
  });
});
