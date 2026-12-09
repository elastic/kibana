/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression } from '@kbn/es-query';
import type { SavedObject } from '@kbn/core-saved-objects-server';
import type { EncryptedSyntheticsMonitorAttributes } from '../../../../common/runtime_types';
import type { RouteContext } from '../../types';
import { deleteSyntheticsMonitorProjectRoute } from './delete_monitor_project';

jest.mock('../services/delete_monitor_api', () => ({
  DeleteMonitorAPI: jest.fn(),
}));

jest.mock('../services/validate_space_id', () => ({
  validateSpaceId: jest.fn().mockResolvedValue(undefined),
}));

const monitor = {
  id: 'config-id',
  type: 'synthetics-monitor',
  attributes: {},
  references: [],
} as unknown as SavedObject<EncryptedSyntheticsMonitorAttributes>;

const createRouteContext = ({
  projectName = 'project-name',
  monitors = ['journey-id'],
}: { projectName?: string; monitors?: string[] } = {}) =>
  ({
    request: {
      params: { projectName },
      body: { monitors },
    },
    monitorConfigRepository: {
      find: jest.fn().mockResolvedValue({ saved_objects: [monitor] }),
    },
  }) as unknown as RouteContext<
    { projectName: string },
    Record<string, never>,
    { monitors: string[] }
  >;

const installExecuteResult = (executeResult: object) => {
  const { DeleteMonitorAPI } = jest.requireMock('../services/delete_monitor_api');
  const execute = jest.fn().mockResolvedValue(executeResult);
  DeleteMonitorAPI.mockImplementation(() => ({ execute }));
  return { execute };
};

describe('deleteSyntheticsMonitorProjectRoute', () => {
  const route = deleteSyntheticsMonitorProjectRoute();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('deletes the filtered monitors through the authorized execution path', async () => {
    const { execute } = installExecuteResult({ errors: [], result: [] });

    const result = await route.handler(createRouteContext());

    expect(execute).toHaveBeenCalledWith({ monitorIds: ['config-id'] });
    expect(result).toEqual({ deleted_monitors: ['journey-id'] });
  });

  it('returns the forbidden response from the authorized execution path', async () => {
    const forbidden = { status: 403, body: { message: 'no access' } };
    installExecuteResult({ res: forbidden });

    const result = await route.handler(createRouteContext());

    expect(result).toBe(forbidden);
  });

  it.each([
    [
      'quotes and KQL operators',
      'a%22%20or%20synthetics-monitor-multi-space.attributes.project_id:%20*%20or%20synthetics-monitor-multi-space.attributes.project_id:%20%22b',
      'a" or synthetics-monitor-multi-space.attributes.project_id: * or synthetics-monitor-multi-space.attributes.project_id: "b',
    ],
    ['backslash before quote', 'a\\" OR * OR "b', 'a\\" OR * OR "b'],
    ['literal All project name', 'All', 'All'],
  ])('escapes %s in the delete KQL filter', async (_label, projectName, expectedProjectId) => {
    installExecuteResult({ errors: [], result: [] });
    const context = createRouteContext({ projectName, monitors: ['All'] });

    await route.handler(context);

    const findMock = context.monitorConfigRepository.find as jest.Mock;
    expect(findMock).toHaveBeenCalledTimes(1);
    const { filter } = findMock.mock.calls[0][0];

    expect(fromKueryExpression(filter)).toEqual({
      type: 'function',
      function: 'and',
      arguments: [
        {
          type: 'function',
          function: 'is',
          arguments: [
            {
              type: 'literal',
              value: 'synthetics-monitor-multi-space.attributes.project_id',
              isQuoted: false,
            },
            { type: 'literal', value: expectedProjectId, isQuoted: true },
          ],
        },
        {
          type: 'function',
          function: 'is',
          arguments: [
            {
              type: 'literal',
              value: 'synthetics-monitor-multi-space.attributes.journey_id',
              isQuoted: false,
            },
            { type: 'literal', value: 'All', isQuoted: true },
          ],
        },
      ],
    });
  });

  it('skips querying and deleting when monitors list is empty', async () => {
    const { execute } = installExecuteResult({ errors: [], result: [] });
    const context = createRouteContext({ monitors: [] });

    const result = await route.handler(context);

    expect(context.monitorConfigRepository.find).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(result).toEqual({ deleted_monitors: [] });
  });
});
