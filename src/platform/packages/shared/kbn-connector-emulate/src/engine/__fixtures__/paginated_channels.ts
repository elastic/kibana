/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../../fetch/create_emulator_fetch';
import type { PaginatedOperation } from '../pagination_descriptor';
import type { RecordedExchange, Recording } from '../stored_responses';

// A spec of channel listings that page in every style, shared by the pagination tests.
const channel = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', example: 'C1' } },
};

const listResponse = (properties: Record<string, unknown>) => ({
  '200': {
    description: 'ok',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: { channels: { type: 'array', items: channel }, ...properties },
        },
      },
    },
  },
});

// Items numbered in sequence, whose number selects the next page.
const sequencedResponse = {
  '200': {
    description: 'ok',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            channels: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id'],
                properties: { id: { type: 'integer', format: 'int32', example: 7 } },
              },
            },
          },
        },
      },
    },
  },
};

const query = (...names: string[]) =>
  names.map((name) => ({
    name,
    in: 'query',
    schema: /cursor|token/.test(name) ? { type: 'string' } : { type: 'integer', maximum: 100 },
  }));

export const spec = {
  openapi: '3.0.3',
  info: { title: 'Test', version: '1' },
  servers: [{ url: 'https://api.example.com' }],
  paths: {
    '/conversations.list': {
      get: {
        parameters: query('cursor', 'limit'),
        responses: listResponse({
          response_metadata: {
            type: 'object',
            properties: { next_cursor: { type: 'string' } },
          },
        }),
      },
    },
    '/offset': {
      get: {
        parameters: query('offset', 'limit'),
        responses: listResponse({ total: { type: 'integer' } }),
      },
    },
    '/pages': { get: { parameters: query('page', 'per_page'), responses: listResponse({}) } },
    '/search': {
      post: {
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  start_cursor: { type: 'string' },
                  page_size: { type: 'integer', maximum: 100 },
                },
              },
            },
          },
        },
        responses: listResponse({
          next_cursor: { type: 'string', nullable: true },
          has_more: { type: 'boolean' },
        }),
      },
    },
    '/events': {
      get: {
        parameters: [{ name: 'X-Cursor', in: 'header', schema: { type: 'string' } }],
        responses: listResponse({}),
      },
    },
    '/issues': { get: { parameters: query('page', 'per_page'), responses: listResponse({}) } },
    '/users': {
      get: {
        parameters: query('$top', '$skiptoken'),
        responses: listResponse({ '@odata.nextLink': { type: 'string' } }),
      },
    },
    '/alerts': {
      get: { responses: listResponse({ nextLink: { type: 'string', format: 'uri' } }) },
    },
    '/nested-search': {
      post: {
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  filter: { type: 'string' },
                  page: {
                    type: 'object',
                    properties: { cursor: { type: 'string' }, limit: { type: 'integer' } },
                  },
                },
              },
            },
          },
        },
        responses: listResponse({ next_cursor: { type: 'string' } }),
      },
    },
    '/hits': {
      get: {
        parameters: [
          { name: 'search_after', in: 'query', schema: { type: 'string' } },
          { name: 'size', in: 'query', schema: { type: 'integer', maximum: 100 } },
        ],
        responses: listResponse({
          channels: {
            type: 'array',
            items: {
              ...channel,
              properties: { ...channel.properties, sort: { type: 'array', items: {} } },
            },
          },
        }),
      },
    },
    '/charges': {
      get: {
        parameters: query('starting_after_cursor', 'limit'),
        responses: listResponse({}),
      },
    },
    '/since': {
      get: {
        parameters: [
          { name: 'since', in: 'query', schema: { type: 'integer', format: 'int32' } },
          ...query('limit'),
        ],
        responses: sequencedResponse,
      },
    },
    '/sparse': {
      get: {
        parameters: [{ name: 'since', in: 'query', schema: {} }, ...query('limit')],
        responses: listResponse({ channels: { type: 'array', items: { type: 'object' } } }),
      },
    },
    '/since-search': {
      post: {
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { since: { type: 'integer' }, limit: { type: 'integer' } },
              },
            },
          },
        },
        responses: sequencedResponse,
      },
    },
    '/bare-hits': {
      get: {
        parameters: query('starting_after_cursor', 'limit'),
        responses: {
          '200': {
            description: 'ok',
            content: { 'application/json': { schema: { type: 'array', items: channel } } },
          },
        },
      },
    },
    '/flagged-hits': {
      get: {
        parameters: query('starting_after_cursor', 'limit'),
        responses: listResponse({ has_more: { type: 'boolean' } }),
      },
    },
    '/users/{id}/items': {
      get: {
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ...query('cursor', 'limit'),
        ],
        responses: listResponse({
          response_metadata: {
            type: 'object',
            properties: { next_cursor: { type: 'string' } },
          },
        }),
      },
    },
    '/monitors': {
      get: {
        parameters: query('page', 'page_size'),
        responses: {
          '200': {
            description: 'ok',
            content: {
              'application/json': { schema: { type: 'array', items: channel } },
            },
          },
        },
      },
    },
  },
};

export const pagination: PaginatedOperation[] = [
  {
    operation: { method: 'POST', path: '/nested-search' },
    pagination: {
      style: 'cursor',
      request: { in: 'body', cursorParam: 'page.cursor', sizeParam: 'page.limit' },
      response: { itemsPath: 'channels', nextPath: 'next_cursor' },
      end: 'missing',
    },
  },
  {
    operation: { method: 'GET', path: '/users/{id}/items' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'cursor', sizeParam: 'limit' },
      response: { itemsPath: 'channels', nextPath: 'response_metadata.next_cursor' },
      end: 'empty_string',
    },
  },
  {
    operation: { method: 'GET', path: '/conversations.list' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'cursor', sizeParam: 'limit' },
      response: { itemsPath: 'channels', nextPath: 'response_metadata.next_cursor' },
      end: 'empty_string',
    },
  },
  {
    operation: { method: 'GET', path: '/offset' },
    pagination: {
      style: 'offset',
      request: { offsetParam: 'offset', sizeParam: 'limit' },
      response: { itemsPath: 'channels', totalPath: 'total' },
    },
  },
  {
    operation: { method: 'GET', path: '/pages' },
    pagination: {
      style: 'page',
      request: { pageParam: 'page', sizeParam: 'per_page' },
      response: { itemsPath: 'channels' },
    },
  },
  {
    operation: { method: 'POST', path: '/search' },
    pagination: {
      style: 'cursor',
      request: { in: 'body', cursorParam: 'start_cursor', sizeParam: 'page_size' },
      response: { itemsPath: 'channels', nextPath: 'next_cursor', hasMorePath: 'has_more' },
      end: 'null',
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/events' },
    pagination: {
      style: 'cursor',
      request: { in: 'header', cursorParam: 'X-Cursor' },
      response: { in: 'header', itemsPath: 'channels', nextPath: 'X-Next-Cursor' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/issues' },
    pagination: {
      style: 'link',
      request: { pageParam: 'page', sizeParam: 'per_page' },
      response: { itemsPath: 'channels' },
    },
  },
  {
    operation: { method: 'GET', path: '/users' },
    pagination: {
      style: 'next_url',
      request: { cursorParam: '$skiptoken', sizeParam: '$top' },
      response: { itemsPath: 'channels', nextPath: '["@odata.nextLink"]' },
    },
  },
  {
    operation: { method: 'GET', path: '/alerts' },
    pagination: {
      style: 'next_url',
      response: { itemsPath: 'channels', nextPath: 'nextLink' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/hits' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'search_after', sizeParam: 'size' },
      response: { in: 'last_item', itemsPath: 'channels', nextPath: 'sort' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/charges' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'starting_after_cursor', sizeParam: 'limit' },
      response: { in: 'last_item', itemsPath: 'channels', nextPath: 'id' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/since' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'since', sizeParam: 'limit' },
      response: { in: 'last_item', itemsPath: 'channels', nextPath: 'id' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/sparse' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'since', sizeParam: 'limit' },
      response: { in: 'last_item', itemsPath: 'channels', nextPath: 'id' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'POST', path: '/since-search' },
    pagination: {
      style: 'cursor',
      request: { in: 'body', cursorParam: 'since', sizeParam: 'limit' },
      response: { in: 'last_item', itemsPath: 'channels', nextPath: 'id' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/bare-hits' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'starting_after_cursor', sizeParam: 'limit' },
      response: { in: 'last_item', itemsPath: '', nextPath: 'id' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/flagged-hits' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'starting_after_cursor', sizeParam: 'limit' },
      response: { in: 'last_item', itemsPath: 'channels', nextPath: 'id', hasMorePath: 'has_more' },
      defaultSize: 2,
    },
  },
  {
    operation: { method: 'GET', path: '/monitors' },
    pagination: {
      style: 'page',
      request: { pageParam: 'page', sizeParam: 'page_size', firstPage: 0 },
      response: { itemsPath: '' },
    },
  },
];

export const createChannelsEmulator = (collectionSize: number) =>
  createEmulatorFetch({ specs: [spec], pagination, collectionSize });

export const toChannels = (...names: string[]) => names.map((id) => ({ id }));

export const slackPage = (
  cursor: string | undefined,
  names: string[],
  next: string
): RecordedExchange => ({
  operation: { method: 'GET', path: '/conversations.list' },
  request: { query: cursor ? { cursor, limit: '2' } : { limit: '2' } },
  response: {
    status: 200,
    body: { channels: toChannels(...names), response_metadata: { next_cursor: next } },
  },
});

export const createRecordedEmulator = (
  exchanges: Recording['exchanges'],
  collectionSize?: number
) =>
  createEmulatorFetch({
    specs: [spec],
    pagination,
    collectionSize,
    recordings: [{ exchanges }],
  });

export const getJson = async (fetch: typeof globalThis.fetch, path: string) => {
  const response = await fetch(`https://api.example.com${path}`);
  return { status: response.status, body: await response.json() };
};

export const ids = ({ channels }: { channels: Array<{ id: string }> }) =>
  channels.map(({ id }) => id);
