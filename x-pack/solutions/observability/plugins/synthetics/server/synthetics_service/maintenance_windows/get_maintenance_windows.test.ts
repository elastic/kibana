/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SyntheticsServerSetup } from '../../types';
import { getMaintenanceWindows } from './get_maintenance_windows';

describe('getMaintenanceWindows', () => {
  it('returns an empty array when the maintenance window client is unavailable', async () => {
    const server = {
      getMaintenanceWindowClientInternal: jest.fn().mockReturnValue(undefined),
    } as unknown as SyntheticsServerSetup;

    expect(await getMaintenanceWindows(server, 'default')).toEqual([]);
  });

  it('paginates across multiple pages until a short page is returned', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => ({ id: `mw-${i}` }));
    const page2 = [{ id: 'mw-1000' }, { id: 'mw-1001' }];
    const find = jest
      .fn()
      .mockResolvedValueOnce({ data: page1, page: 1, perPage: 1000, total: 1002 })
      .mockResolvedValueOnce({ data: page2, page: 2, perPage: 1000, total: 1002 });
    const server = {
      getMaintenanceWindowClientInternal: jest.fn().mockReturnValue({ find }),
    } as unknown as SyntheticsServerSetup;

    const result = await getMaintenanceWindows(server, '*');

    expect(result).toHaveLength(1002);
    expect(find).toHaveBeenCalledTimes(2);
    expect(find).toHaveBeenNthCalledWith(1, { page: 1, perPage: 1000, namespaces: ['*'] });
    expect(find).toHaveBeenNthCalledWith(2, { page: 2, perPage: 1000, namespaces: ['*'] });
  });

  it('deduplicates array namespaces', async () => {
    const find = jest
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 'mw-1' }], page: 1, perPage: 1000, total: 1 });
    const server = {
      getMaintenanceWindowClientInternal: jest.fn().mockReturnValue({ find }),
    } as unknown as SyntheticsServerSetup;

    const result = await getMaintenanceWindows(server, ['default', 'space1', 'default']);

    expect(result).toEqual([{ id: 'mw-1' }]);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith({
      page: 1,
      perPage: 1000,
      namespaces: ['default', 'space1'],
    });
  });
});
