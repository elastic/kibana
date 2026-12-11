/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';

import type { ListsPluginRouter } from '../types';

import { createEndpointListItemRoute } from './create_endpoint_list_item_route';

describe('createEndpointListItemRoute', () => {
  const getExceptionListItem = jest.fn();
  const getEndpointListItem = jest.fn();
  const createEndpointListItem = jest.fn();
  let handler: (context: unknown, request: unknown, response: unknown) => Promise<unknown>;

  const response = {
    custom: jest.fn((options) => options),
    ok: jest.fn((options) => options),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    const router = {
      versioned: {
        post: () => ({
          addVersion: (_: unknown, routeHandler: typeof handler): void => {
            handler = routeHandler;
          },
        }),
      },
    } as unknown as ListsPluginRouter;
    createEndpointListItemRoute(router);
  });

  const callRoute = (): Promise<unknown> => {
    const context = {
      lists: Promise.resolve({
        getExceptionListClient: () => ({
          createEndpointListItem,
          getEndpointListItem,
          getExceptionListItem,
        }),
      }),
    };
    const request = httpServerMock.createKibanaRequest({
      body: {
        description: 'description',
        entries: [{ field: 'file.name', operator: 'included', type: 'match', value: 'a.exe' }],
        item_id: 'shared-item-id',
        name: 'name',
        os_types: ['windows'],
        type: 'simple',
      },
    });
    return handler(context, request, response);
  };

  it('answers 409 when another agnostic list already uses the item_id', async () => {
    // An item of another list (for example trusted apps) holds the item_id. The endpoint list
    // lookup ignores it, so the uniqueness check must not rely on that lookup.
    getExceptionListItem.mockResolvedValue({ item_id: 'shared-item-id', list_id: 'other_list' });
    getEndpointListItem.mockResolvedValue(null);

    await callRoute();

    expect(getExceptionListItem).toHaveBeenCalledWith({
      id: undefined,
      itemId: 'shared-item-id',
      namespaceType: 'agnostic',
    });
    expect(createEndpointListItem).not.toHaveBeenCalled();
    expect(response.custom).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409 }));
    const [[{ body }]] = response.custom.mock.calls;
    expect(JSON.parse(body.toString()).message).toEqual(
      'exception list item id: "shared-item-id" already exists'
    );
  });
});
