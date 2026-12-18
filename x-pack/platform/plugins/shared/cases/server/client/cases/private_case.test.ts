/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConfigSchema } from '../../config';
import { MAX_ASSIGNEES_PER_CASE } from '../../../common/constants';
import { createLicensingServiceMock } from '../../services/mocks';
import { mockCases } from '../../mocks';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import {
  applyPrivateCaseRulesToUpdates,
  assertCanMakeCasesPrivate,
  isPrivateCase,
  resolvePrivateCreateAssignees,
} from './private_case';

describe('private_case', () => {
  const enabledConfig = ConfigSchema.validate({ privateCases: { enabled: true } });
  const disabledConfig = ConfigSchema.validate({});
  const user = { profile_uid: 'actor' };

  const getLicensing = (isEnterprise: boolean) => {
    const licensingService = createLicensingServiceMock();
    licensingService.isAtLeastEnterprise.mockResolvedValue(isEnterprise);
    return licensingService;
  };

  const getCasesMap = (attributes: Partial<CaseSavedObjectTransformed['attributes']> = {}) =>
    new Map<string, CaseSavedObjectTransformed>([
      [
        'case-1',
        {
          ...mockCases[0],
          id: 'case-1',
          attributes: { ...mockCases[0].attributes, ...attributes },
        },
      ],
    ]);

  it('defaults the flag to off', () => {
    expect(disabledConfig.privateCases.enabled).toBe(false);
  });

  describe('isPrivateCase', () => {
    it('treats a case without the attribute as not private', () => {
      expect(isPrivateCase({})).toBe(false);
      expect(isPrivateCase({ private: false })).toBe(false);
      expect(isPrivateCase({ private: true })).toBe(true);
    });
  });

  describe('assertCanMakeCasesPrivate', () => {
    it('passes with an Enterprise license', async () => {
      await expect(assertCanMakeCasesPrivate(getLicensing(true))).resolves.toBeUndefined();
    });

    it('is forbidden without an Enterprise license', async () => {
      await expect(assertCanMakeCasesPrivate(getLicensing(false))).rejects.toThrow(
        'In order to make cases private, you must be subscribed to an Elastic Enterprise license'
      );
    });
  });

  describe('resolvePrivateCreateAssignees', () => {
    const run = (overrides: Partial<Parameters<typeof resolvePrivateCreateAssignees>[0]> = {}) =>
      resolvePrivateCreateAssignees({
        isPrivate: true,
        assignees: undefined,
        user,
        config: enabledConfig,
        licensingService: getLicensing(true),
        ...overrides,
      });

    it('does nothing when private is not sent, even with the flag off', async () => {
      await expect(
        run({ isPrivate: undefined, config: disabledConfig, assignees: [{ uid: 'a' }] })
      ).resolves.toEqual([{ uid: 'a' }]);
    });

    it('rejects private with the flag off', async () => {
      await expect(run({ config: disabledConfig })).rejects.toThrow(
        'Private cases are not enabled'
      );
      await expect(run({ config: disabledConfig, isPrivate: false })).rejects.toThrow(
        'Private cases are not enabled'
      );
    });

    it('does not check the license or change assignees for private false', async () => {
      const licensingService = getLicensing(false);

      await expect(
        run({ isPrivate: false, assignees: [{ uid: 'a' }], licensingService })
      ).resolves.toEqual([{ uid: 'a' }]);
      expect(licensingService.isAtLeastEnterprise).not.toHaveBeenCalled();
    });

    it('is forbidden without an Enterprise license', async () => {
      await expect(run({ licensingService: getLicensing(false) })).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
    });

    it('makes the creator the first assignee when nobody is assigned', async () => {
      await expect(run()).resolves.toEqual([{ uid: 'actor' }]);
    });

    it('adds the creator to the requested assignees when missing', async () => {
      await expect(run({ assignees: [{ uid: 'a' }] })).resolves.toEqual([
        { uid: 'a' },
        { uid: 'actor' },
      ]);
    });

    it('keeps the assignees when the creator is already assigned', async () => {
      const assignees = [{ uid: 'actor' }, { uid: 'a' }];

      await expect(run({ assignees })).resolves.toBe(assignees);
    });

    it('rejects when nobody can be assigned because the caller has no profile', async () => {
      await expect(run({ user: {} })).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(run({ user: {} })).rejects.toThrow('at least one assignee');
    });

    it('rejects when adding the creator would exceed the assignee limit', async () => {
      const assignees = Array.from({ length: MAX_ASSIGNEES_PER_CASE }, (_, i) => ({
        uid: `u${i}`,
      }));

      await expect(run({ assignees })).rejects.toThrow('would exceed the limit');
    });
  });

  describe('applyPrivateCaseRulesToUpdates', () => {
    const run = (
      requests: Parameters<typeof applyPrivateCaseRulesToUpdates>[0]['requests'],
      overrides: Partial<Parameters<typeof applyPrivateCaseRulesToUpdates>[0]> = {}
    ) =>
      applyPrivateCaseRulesToUpdates({
        requests,
        casesMap: getCasesMap({ assignees: [{ uid: 'a' }] }),
        user,
        config: enabledConfig,
        licensingService: getLicensing(true),
        ...overrides,
      });

    const request = { id: 'case-1', version: 'WzAsMV0=' };

    it('returns requests untouched when nothing is private', async () => {
      const requests = [{ ...request, title: 'new title' }];

      await expect(run(requests, { config: disabledConfig })).resolves.toEqual(requests);
    });

    it('rejects private with the flag off', async () => {
      await expect(
        run([{ ...request, private: true }], { config: disabledConfig })
      ).rejects.toThrow('Private cases are not enabled');
    });

    it('is forbidden to make a case private without an Enterprise license', async () => {
      await expect(
        run([{ ...request, private: true }], { licensingService: getLicensing(false) })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });

    it('does not check the license when the case is already private', async () => {
      const licensingService = getLicensing(false);

      await expect(
        run([{ ...request, private: true }], {
          casesMap: getCasesMap({ private: true, assignees: [{ uid: 'a' }] }),
          licensingService,
        })
      ).resolves.toHaveLength(1);
      expect(licensingService.isAtLeastEnterprise).not.toHaveBeenCalled();
    });

    it('does not check the license for making a case public', async () => {
      const licensingService = getLicensing(false);

      await expect(
        run([{ ...request, private: false }], {
          casesMap: getCasesMap({ private: true, assignees: [{ uid: 'a' }] }),
          licensingService,
        })
      ).resolves.toEqual([{ ...request, private: false }]);
      expect(licensingService.isAtLeastEnterprise).not.toHaveBeenCalled();
    });

    it('adds the acting user to the existing assignees when making a case private', async () => {
      await expect(run([{ ...request, private: true }])).resolves.toEqual([
        { ...request, private: true, assignees: [{ uid: 'a' }, { uid: 'actor' }] },
      ]);
    });

    it('uses the requested assignees when making a case private', async () => {
      await expect(
        run([{ ...request, private: true, assignees: [{ uid: 'b' }] }])
      ).resolves.toEqual([
        { ...request, private: true, assignees: [{ uid: 'b' }, { uid: 'actor' }] },
      ]);
    });

    it('rejects making a case private when it has no assignees, even if the caller has a profile', async () => {
      await expect(
        run([{ ...request, private: true }], { casesMap: getCasesMap({ assignees: [] }) })
      ).rejects.toThrow('at least one assignee');
    });

    it('rejects making a case private while clearing the assignees in the same request', async () => {
      await expect(run([{ ...request, private: true, assignees: [] }])).rejects.toThrow(
        'at least one assignee'
      );
    });

    it('makes a case without assignees private when the request assigns someone', async () => {
      await expect(
        run([{ ...request, private: true, assignees: [{ uid: 'b' }] }], {
          casesMap: getCasesMap({ assignees: [] }),
        })
      ).resolves.toEqual([
        { ...request, private: true, assignees: [{ uid: 'b' }, { uid: 'actor' }] },
      ]);
    });

    it('rejects removing the last assignee of a private case', async () => {
      await expect(
        run([{ ...request, assignees: [] }], {
          casesMap: getCasesMap({ private: true, assignees: [{ uid: 'a' }] }),
        })
      ).rejects.toThrow('Cannot remove the last assignee of the private case case-1');
    });

    it('rejects removing the last assignee of a stored private case with the flag off', async () => {
      await expect(
        run([{ ...request, assignees: [] }], {
          casesMap: getCasesMap({ private: true, assignees: [{ uid: 'a' }] }),
          config: disabledConfig,
        })
      ).rejects.toThrow('Cannot remove the last assignee');
    });

    it('allows replacing the assignees of a private case with others', async () => {
      const requests = [{ ...request, assignees: [{ uid: 'b' }] }];

      await expect(
        run(requests, { casesMap: getCasesMap({ private: true, assignees: [{ uid: 'a' }] }) })
      ).resolves.toEqual(requests);
    });

    it('allows removing all assignees while making the case public', async () => {
      const requests = [{ ...request, private: false, assignees: [] }];

      await expect(
        run(requests, { casesMap: getCasesMap({ private: true, assignees: [{ uid: 'a' }] }) })
      ).resolves.toEqual(requests);
    });

    it('allows removing all assignees of a case that is not private', async () => {
      const requests = [{ ...request, assignees: [] }];

      await expect(run(requests)).resolves.toEqual(requests);
    });

    it('passes through requests for unknown cases', async () => {
      const requests = [{ id: 'missing', version: 'WzAsMV0=', assignees: [] }];

      await expect(run(requests)).resolves.toEqual(requests);
    });

    it('checks the license once for many cases made private', async () => {
      const licensingService = getLicensing(true);
      const casesMap = getCasesMap({ assignees: [{ uid: 'a' }] });
      casesMap.set('case-2', { ...casesMap.get('case-1')!, id: 'case-2' });

      await run(
        [
          { ...request, private: true },
          { ...request, id: 'case-2', private: true },
        ],
        { casesMap, licensingService }
      );

      expect(licensingService.isAtLeastEnterprise).toHaveBeenCalledTimes(1);
    });
  });
});
