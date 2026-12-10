/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { clearAutomationTeams } from './clear_automation_teams';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';

const so = (
  id: string,
  teams: string[] | undefined,
  version = '1'
): {
  id: string;
  type: string;
  version: string;
  attributes: { name: string; teams?: string[] };
} => ({
  id,
  type: NIGHTSHIFT_AUTOMATION_SO_TYPE,
  version,
  attributes: { name: id, teams },
});

describe('clearAutomationTeams', () => {
  it('bulk-updates only automations that still have teams', async () => {
    const bulkUpdate = jest.fn().mockResolvedValue({});
    const find = jest.fn().mockResolvedValue({
      saved_objects: [
        so('a', ['payments']),
        so('b', []),
        so('c', undefined),
        so('d', ['search', 'payments'], '9'),
      ],
      total: 4,
    });

    await expect(clearAutomationTeams({ find, bulkUpdate } as never)).resolves.toBe(2);

    expect(bulkUpdate).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'a',
        type: NIGHTSHIFT_AUTOMATION_SO_TYPE,
        attributes: { teams: [], updatedAt: expect.any(String) },
        version: '1',
      }),
      expect.objectContaining({
        id: 'd',
        attributes: { teams: [], updatedAt: expect.any(String) },
        version: '9',
      }),
    ]);
  });

  it('does nothing when no automation has a team', async () => {
    const bulkUpdate = jest.fn();
    const find = jest.fn().mockResolvedValue({
      saved_objects: [so('a', []), so('b', undefined)],
      total: 2,
    });

    await expect(clearAutomationTeams({ find, bulkUpdate } as never)).resolves.toBe(0);
    expect(bulkUpdate).not.toHaveBeenCalled();
  });
});
