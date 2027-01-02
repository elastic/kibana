/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject } from '@kbn/core/server';

import { createAppContextStartContractMock } from '../../mocks';
import { appContextService } from '../app_context';
import type { PackagePolicySOAttributes } from '../../types';
import {
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
} from '../../../common/constants';

import {
  deletePrevRevisions,
  getPrevRevisions,
  syncPrevRevisionSpaces,
  writePrevRevisions,
} from './prev_revision';

const TYPE = PACKAGE_POLICY_SAVED_OBJECT_TYPE;

const notFound = (id: string) => ({
  id,
  type: TYPE,
  attributes: {},
  references: [],
  error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
});

const so = (
  id: string,
  namespaces: string[],
  attributes: Partial<PackagePolicySOAttributes> = {}
): SavedObject<PackagePolicySOAttributes> => ({
  id,
  type: TYPE,
  namespaces,
  references: [],
  version: 'WzEsMV0=',
  attributes: {
    name: id,
    latest_revision: !id.endsWith(':prev'),
    ...attributes,
  } as PackagePolicySOAttributes,
});

describe('prev_revision', () => {
  let soClient: ReturnType<typeof appContextService.getInternalUserSOClientWithoutSpaceExtension>;

  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());
    soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  describe('getPrevRevisions', () => {
    it('looks up the :prev snapshots in all spaces and skips missing ones', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['default']), notFound('pp2:prev')],
      } as any);

      const result = await getPrevRevisions(TYPE, ['pp1', 'pp2']);

      expect(soClient.bulkGet).toHaveBeenCalledWith([
        { id: 'pp1:prev', type: TYPE, namespaces: ['*'] },
        { id: 'pp2:prev', type: TYPE, namespaces: ['*'] },
      ]);
      expect([...result.keys()]).toEqual(['pp1']);
      expect(result.get('pp1')?.id).toBe('pp1:prev');
    });

    it('ignores package policies whose id looks like a :prev snapshot id', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['other'], { latest_revision: true })],
      });

      const result = await getPrevRevisions(TYPE, ['pp1']);

      expect(result.size).toBe(0);
    });

    it('does not pass namespaces for the legacy space agnostic type', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({ saved_objects: [notFound('pp1:prev')] });

      await getPrevRevisions(LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE, ['pp1']);

      expect(soClient.bulkGet).toHaveBeenCalledWith([
        { id: 'pp1:prev', type: LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE },
      ]);
    });

    it('throws on errors other than not found', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [
          { ...notFound('pp1:prev'), error: { statusCode: 500, error: 'err', message: 'boom' } },
        ],
      } as any);

      await expect(getPrevRevisions(TYPE, ['pp1'])).rejects.toBeTruthy();
    });
  });

  describe('writePrevRevisions', () => {
    beforeEach(() => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({ saved_objects: [notFound('pp1:prev')] });
      jest.mocked(soClient.bulkDelete).mockResolvedValue({ statuses: [] });
    });

    it('overwrites the :prev snapshots in the spaces of the package policy', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['default'])],
      });
      jest.mocked(soClient.bulkCreate).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['default', 't1'])],
      });

      await writePrevRevisions(TYPE, [
        so('pp1', ['default', 't1'], { revision: 3, latest_revision: true }),
      ]);

      expect(soClient.bulkGet).toHaveBeenCalledWith([
        { id: 'pp1:prev', type: TYPE, namespaces: ['*'] },
      ]);
      expect(soClient.bulkDelete).not.toHaveBeenCalled();
      expect(soClient.bulkCreate).toHaveBeenCalledWith(
        [
          {
            type: TYPE,
            id: 'pp1:prev',
            attributes: { name: 'pp1', revision: 3, latest_revision: false },
            references: [],
            initialNamespaces: ['default', 't1'],
          },
        ],
        { overwrite: true }
      );
    });

    it('does not set initialNamespaces for the legacy space agnostic type', async () => {
      jest.mocked(soClient.bulkCreate).mockResolvedValue({ saved_objects: [so('pp1:prev', [])] });

      await writePrevRevisions(LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE, [
        { ...so('pp1', []), namespaces: undefined },
      ]);

      expect(jest.mocked(soClient.bulkCreate).mock.calls[0][0][0]).not.toHaveProperty(
        'initialNamespaces'
      );
    });

    it('deletes a :prev snapshot that is in none of the package policy spaces before creating it', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['default']), so('pp2:prev', ['t1'])],
      });
      jest.mocked(soClient.bulkCreate).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['t1']), so('pp2:prev', ['t1'])],
      });

      await writePrevRevisions(TYPE, [so('pp1', ['t1']), so('pp2', ['t1'])]);

      expect(soClient.bulkDelete).toHaveBeenCalledTimes(1);
      expect(soClient.bulkDelete).toHaveBeenCalledWith([{ id: 'pp1:prev', type: TYPE }], {
        force: true,
        namespace: 'default',
      });
      expect(jest.mocked(soClient.bulkCreate).mock.calls[0][0]).toEqual([
        expect.objectContaining({ id: 'pp1:prev', initialNamespaces: ['t1'] }),
        expect.objectContaining({ id: 'pp2:prev', initialNamespaces: ['t1'] }),
      ]);
    });

    it('never replaces a package policy whose id looks like a :prev snapshot id', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['other'], { latest_revision: true }), notFound('pp2:prev')],
      });
      jest.mocked(soClient.bulkCreate).mockResolvedValue({
        saved_objects: [so('pp2:prev', ['default'])],
      });

      await writePrevRevisions(TYPE, [so('pp1', ['default']), so('pp2', ['default'])]);

      expect(soClient.bulkDelete).not.toHaveBeenCalled();
      expect(jest.mocked(soClient.bulkCreate).mock.calls[0][0]).toEqual([
        expect.objectContaining({ id: 'pp2:prev' }),
      ]);
      expect(appContextService.getLogger().warn).toHaveBeenCalledWith(
        'Not saving previous revisions of package policies [pp1]: their previous revision id is used by another package policy'
      );
    });

    it('throws on per object errors', async () => {
      jest.mocked(soClient.bulkCreate).mockResolvedValue({
        saved_objects: [
          {
            id: 'pp1:prev',
            type: TYPE,
            error: { statusCode: 400, error: 'Bad Request', message: 'boom' },
          },
        ],
      });

      await expect(writePrevRevisions(TYPE, [so('pp1', ['default'])])).rejects.toThrow(
        'Failed to save previous package policy revisions: pp1:prev: boom'
      );
    });

    it('does nothing without package policies', async () => {
      await writePrevRevisions(TYPE, []);
      expect(soClient.bulkGet).not.toHaveBeenCalled();
      expect(soClient.bulkCreate).not.toHaveBeenCalled();
    });
  });

  describe('syncPrevRevisionSpaces', () => {
    it('moves :prev snapshots to the spaces of their package policy', async () => {
      jest
        .mocked(soClient.bulkGet)
        .mockResolvedValueOnce({
          saved_objects: [
            so('pp1:prev', ['default']),
            so('pp2:prev', ['default']),
            notFound('pp3:prev'),
            so('pp4:prev', ['default', 't1']),
          ],
        } as any)
        .mockResolvedValueOnce({
          saved_objects: [
            so('pp1', ['default', 't1']),
            so('pp2', ['default', 't1']),
            so('pp4', ['default', 't1']),
          ],
        });
      jest.mocked(soClient.updateObjectsSpaces).mockResolvedValue({ objects: [] });

      await syncPrevRevisionSpaces(['pp1', 'pp2', 'pp3', 'pp4']);

      expect(soClient.bulkGet).toHaveBeenLastCalledWith([
        { id: 'pp1', type: TYPE, namespaces: ['*'] },
        { id: 'pp2', type: TYPE, namespaces: ['*'] },
        { id: 'pp4', type: TYPE, namespaces: ['*'] },
      ]);
      expect(soClient.updateObjectsSpaces).toHaveBeenCalledTimes(1);
      expect(soClient.updateObjectsSpaces).toHaveBeenCalledWith(
        [
          { id: 'pp1:prev', type: TYPE },
          { id: 'pp2:prev', type: TYPE },
        ],
        ['t1'],
        [],
        { refresh: 'wait_for', namespace: 'default' }
      );
    });

    it('adds the missing spaces and removes the extra ones', async () => {
      jest
        .mocked(soClient.bulkGet)
        .mockResolvedValueOnce({ saved_objects: [so('pp1:prev', ['default', 't2'])] })
        .mockResolvedValueOnce({ saved_objects: [so('pp1', ['t1'])] });
      jest.mocked(soClient.updateObjectsSpaces).mockResolvedValue({ objects: [] });

      await syncPrevRevisionSpaces(['pp1']);

      expect(soClient.updateObjectsSpaces).toHaveBeenCalledWith(
        [{ id: 'pp1:prev', type: TYPE }],
        ['t1'],
        ['default', 't2'],
        { refresh: 'wait_for', namespace: 'default' }
      );
    });

    it('addresses a :prev snapshot shared with all spaces without a namespace', async () => {
      jest
        .mocked(soClient.bulkGet)
        .mockResolvedValueOnce({ saved_objects: [so('pp1:prev', ['*'])] })
        .mockResolvedValueOnce({ saved_objects: [so('pp1', ['t1'])] });
      jest.mocked(soClient.updateObjectsSpaces).mockResolvedValue({ objects: [] });

      await syncPrevRevisionSpaces(['pp1']);

      expect(soClient.updateObjectsSpaces).toHaveBeenCalledWith(
        [{ id: 'pp1:prev', type: TYPE }],
        ['t1'],
        ['*'],
        { refresh: 'wait_for', namespace: undefined }
      );
    });

    it('never moves a package policy whose id looks like a :prev snapshot id', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValueOnce({
        saved_objects: [so('pp1:prev', ['other'], { latest_revision: true })],
      });

      await syncPrevRevisionSpaces(['pp1']);

      expect(soClient.bulkGet).toHaveBeenCalledTimes(1);
      expect(soClient.updateObjectsSpaces).not.toHaveBeenCalled();
    });

    it('does nothing when no :prev snapshot exists', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({ saved_objects: [notFound('pp1:prev')] });

      await syncPrevRevisionSpaces(['pp1']);

      expect(soClient.bulkGet).toHaveBeenCalledTimes(1);
      expect(soClient.updateObjectsSpaces).not.toHaveBeenCalled();
    });
  });

  describe('deletePrevRevisions', () => {
    it('deletes :prev snapshots from every space, grouped by the space they can be found in', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [
          so('pp1:prev', ['default']),
          notFound('pp2:prev'),
          so('pp3:prev', ['t1', 'default']),
        ],
      } as any);
      jest.mocked(soClient.bulkDelete).mockResolvedValue({ statuses: [] });

      await deletePrevRevisions(TYPE, ['pp1', 'pp2', 'pp3']);

      expect(soClient.bulkDelete).toHaveBeenCalledTimes(2);
      expect(soClient.bulkDelete).toHaveBeenCalledWith([{ id: 'pp1:prev', type: TYPE }], {
        force: true,
        namespace: 'default',
      });
      expect(soClient.bulkDelete).toHaveBeenCalledWith([{ id: 'pp3:prev', type: TYPE }], {
        force: true,
        namespace: 't1',
      });
    });

    it('never deletes a package policy whose id looks like a :prev snapshot id', async () => {
      jest.mocked(soClient.bulkGet).mockResolvedValue({
        saved_objects: [so('pp1:prev', ['other'], { latest_revision: true })],
      });

      await deletePrevRevisions(TYPE, ['pp1']);

      expect(soClient.bulkDelete).not.toHaveBeenCalled();
    });

    it('logs errors instead of throwing', async () => {
      jest.mocked(soClient.bulkGet).mockRejectedValue(new Error('boom'));

      await expect(deletePrevRevisions(TYPE, ['pp1'])).resolves.toBeUndefined();
      expect(appContextService.getLogger().error).toHaveBeenCalledWith(
        'Error deleting previous package policy revisions: Error: boom'
      );
    });
  });
});
