/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DefaultSyntheticsMultiSpaceSettingsRepository } from '../../services/synthetics_multi_space_settings_repository';
import type { RouteContext } from '../types';
import {
  editMonitorPolicyRoute,
  getMonitorPolicyRoute,
  MonitorPolicySchema,
} from './monitor_policy';

describe('monitor policy route', () => {
  const getStored = jest.spyOn(
    DefaultSyntheticsMultiSpaceSettingsRepository.prototype,
    'getStored'
  );
  const save = jest.spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'save');
  const atSpaces = jest.fn();
  const globally = jest.fn();
  const forbidden = jest.fn().mockReturnValue({ status: 403 });
  const conflict = jest.fn().mockReturnValue({ status: 409 });

  const put = (body: Record<string, unknown>, spaceId = 'marketing') => {
    const server = {
      coreStart: {
        savedObjects: { getScopedClient: jest.fn(), createInternalRepository: jest.fn() },
      },
      security: {
        authz: {
          mode: { useRbacForRequest: () => true },
          actions: { api: { get: (privilege: string) => `api:${privilege}` } },
          checkPrivilegesWithRequest: () => ({ atSpaces, globally }),
        },
      },
    };
    return editMonitorPolicyRoute().handler({
      server,
      request: { body },
      response: { forbidden, conflict },
      spaceId,
    } as any);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getStored.mockResolvedValue({ spaces: ['marketing'] });
    save.mockResolvedValue({ spaces: ['marketing'] });
  });

  it('requires the privilege in the spaces that have and get the policy', async () => {
    atSpaces.mockResolvedValue({ hasAllRequested: false });

    await put({ allowedMonitorTypes: [], spaces: ['sales'] });

    expect(atSpaces).toHaveBeenCalledWith(['marketing', 'sales'], {
      kibana: ['api:manage-monitor-policy'],
    });
    expect(forbidden).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('requires the privilege globally to apply the policy to all spaces', async () => {
    globally.mockResolvedValue({ hasAllRequested: true });

    await put({ allowedMonitorTypes: [], spaces: ['*'] });

    expect(globally).toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith({ allowedMonitorTypes: [] }, ['*']);
  });

  it('does not move the policy when saved from a space that does not share it', async () => {
    await put({ allowedMonitorTypes: [], spaces: ['sales'] }, 'sales');

    expect(conflict).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('returns the policy and only the space IDs accessible to the reader', async () => {
    const get = jest
      .spyOn(DefaultSyntheticsMultiSpaceSettingsRepository.prototype, 'get')
      .mockResolvedValue({
        allowedMonitorTypes: ['http'],
        minimumCheckIntervals: { http: 300 },
        spaces: ['marketing', 'private-space'],
      });
    const request = { spaceId: 'marketing' };
    const createSpacesClient = jest.fn().mockReturnValue({
      getAll: jest.fn().mockResolvedValue([{ id: 'marketing' }, { id: 'other-space' }]),
    });

    try {
      const result = await getMonitorPolicyRoute().handler({
        request,
        server: {
          coreStart: { savedObjects: { getScopedClient: jest.fn() } },
          spaces: { spacesService: { createSpacesClient } },
        },
      } as unknown as RouteContext);

      expect(createSpacesClient).toHaveBeenCalledWith(request);
      expect(result).toEqual({
        allowedMonitorTypes: ['http'],
        minimumCheckIntervals: { http: 300 },
        spaces: ['marketing'],
      });
    } finally {
      get.mockRestore();
    }
  });

  it.each([
    [{ icmp: 180, tcp: 0, http: 300, browser: 600 }, true],
    // Every type is required so that clearing a minimum overwrites the stored one.
    [{ icmp: 180 }, false],
    [{ icmp: 45, tcp: 0, http: 0, browser: 0 }, false],
  ])('validates the minimum check intervals %j', (minimumCheckIntervals, success) => {
    expect(MonitorPolicySchema.safeParse({ minimumCheckIntervals }).success).toBe(success);
  });
});
