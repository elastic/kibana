/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression } from '@kbn/es-query';
import { loggerMock } from '@kbn/logging-mocks';
import type { RouteContext } from '../../types';
import { getSyntheticsProjectMonitorsRoute } from './get_monitor_project';

const createRouteContext = (projectName: string) =>
  ({
    request: {
      params: { projectName },
      query: {},
    },
    server: {
      logger: loggerMock.create(),
    },
    monitorConfigRepository: {
      find: jest.fn().mockResolvedValue({ saved_objects: [], total: 0 }),
    },
  }) as unknown as RouteContext<
    { projectName: string },
    { per_page?: number; search_after?: string }
  >;

describe('getSyntheticsProjectMonitorsRoute', () => {
  const route = getSyntheticsProjectMonitorsRoute();

  it.each([
    [
      'quotes and KQL operators',
      'a%22%20or%20synthetics-monitor-multi-space.attributes.project_id:%20*%20or%20synthetics-monitor-multi-space.attributes.project_id:%20%22b',
      'a" or synthetics-monitor-multi-space.attributes.project_id: * or synthetics-monitor-multi-space.attributes.project_id: "b',
    ],
    ['backslash before quote', 'a\\" OR * OR "b', 'a\\" OR * OR "b'],
    ['literal All project name', 'All', 'All'],
  ])('escapes %s in the project_id KQL filter', async (_label, rawProjectName, expectedValue) => {
    const context = createRouteContext(rawProjectName);

    await route.handler(context);

    const findMock = context.monitorConfigRepository.find as jest.Mock;
    expect(findMock).toHaveBeenCalledTimes(1);
    const { filter } = findMock.mock.calls[0][0];

    expect(fromKueryExpression(filter)).toEqual({
      type: 'function',
      function: 'is',
      arguments: [
        {
          type: 'literal',
          value: 'synthetics-monitor-multi-space.attributes.project_id',
          isQuoted: false,
        },
        { type: 'literal', value: expectedValue, isQuoted: true },
      ],
    });
  });
});
