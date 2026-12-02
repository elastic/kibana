/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { nightshiftInvestigationsRouteRepository } from '.';

const endpoint = 'POST /internal/nightshift/investigations/{id}/lifecycle_events' as const;
const { handler } = nightshiftInvestigationsRouteRepository[endpoint];

it.each([['running'], ['completed'], ['failed']])(
  'accepts a %s call from an older workflow definition and emits nothing',
  async (status) => {
    const getTriggerEmitter = jest.fn();
    const getInvestigationsClient = jest.fn();

    const result = await handler({
      request: { spaceId: 'default' },
      params: { path: { id: 'inv-1' }, body: { status } },
      getTriggerEmitter,
      getInvestigationsClient,
    } as never);

    expect(result).toEqual({ accepted: false });
    expect(getTriggerEmitter).not.toHaveBeenCalled();
    expect(getInvestigationsClient).not.toHaveBeenCalled();
  }
);
