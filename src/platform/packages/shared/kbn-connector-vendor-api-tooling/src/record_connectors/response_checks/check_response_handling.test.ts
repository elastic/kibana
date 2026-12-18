/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { ResponseHandlingFinding } from './response_findings';
import { checkResponseHandling } from './check_response_handling';
import {
  action,
  check,
  connector,
  idInput,
  kindsOf,
  noInput,
  pagination,
  specs,
  V1,
} from './__fixtures__/response_check_fixtures';
import type { Page } from './__fixtures__/response_check_fixtures';

describe('checkResponseHandling', () => {
  let findings: ResponseHandlingFinding[];

  beforeAll(async () => {
    findings = await check();
  });

  it.each(['listAll', 'listPage', 'getItem'])('finds nothing wrong with %s', (name) => {
    expect(kindsOf(findings, name)).toEqual([]);
  });
  it('runs only the modes it is given', async () => {
    const onlyBoundary = await check({ modes: ['boundary'] });
    expect(onlyBoundary.map(({ action: name, kind }) => `${name} ${kind}`).sort()).toEqual([
      'getItemLooping boundary-failure',
      'getItemShortName boundary-failure',
    ]);
  });

  it('skips the checks an action opts out of, with a reason', async () => {
    const reason = 'Deliberately different';
    const optedOut = await check({
      fixtures: {
        listLooping: { responseChecks: { pagination: reason } },
        listDropsFirst: { responseChecks: { pagination: reason } },
        listDropsLastBig: { responseChecks: { pagination: reason } },
        getItemLooping: { responseChecks: { boundary: reason } },
        getEither: { responseChecks: { errors: reason } },
        listDropsLastHuge: { responseChecks: { pagination: reason } },
        listDropsLast: { responseChecks: { pagination: reason } },
        getItemCrashing: { responseChecks: { errors: reason } },
        getItemSwallowing: { responseChecks: { errors: reason } },
        deleteItemSwallowing: { responseChecks: { errors: reason } },
        listSwallowing: { responseChecks: { errors: reason } },
        getItemShortName: { responseChecks: { boundary: reason } },
      },
    });
    expect(optedOut).toEqual([]);
  });
  it('reports a check an action opts out of that finds nothing to opt out of', async () => {
    const reason = 'No longer needed';
    const stale = await check({
      fixtures: {
        getItem: { responseChecks: { boundary: reason, errors: reason } },
        listAll: { responseChecks: { pagination: reason } },
      },
    });
    expect(stale.filter(({ kind }) => kind === 'unused-opt-out')).toEqual([
      { kind: 'unused-opt-out', action: 'getItem', check: 'boundary' },
      { kind: 'unused-opt-out', action: 'getItem', check: 'errors' },
      { kind: 'unused-opt-out', action: 'listAll', check: 'pagination' },
    ]);
  });
  it('runs an action under the first auth type it sends a request under', async () => {
    const needsBearer: ConnectorSpec = {
      ...connector,
      auth: { types: ['basic', 'bearer'] },
      actions: {
        // Refuses the first auth type before it sends a request, as Gmail's `ears` does.
        getItemNeedsBearer: action(idInput, async (ctx, { id }) => {
          if (ctx.secrets?.authType === 'basic') {
            throw new Error('This action needs a bearer token');
          }
          try {
            return (await ctx.client.get(`${V1}/items/${id}`)).data;
          } catch (error) {
            const { response } = error as { response: { data: { error: { message: string } } } };
            throw new Error(response.data.error.message);
          }
        }),
      },
    };
    const underAuth = await checkResponseHandling({ connector: needsBearer, specs, pagination });
    expect(underAuth).toContainEqual(
      expect.objectContaining({ kind: 'error-crash', action: 'getItemNeedsBearer', status: 400 })
    );
  });
  describe('an action that needs the responses in its fixture to run', () => {
    const responses = [
      {
        method: 'get',
        path: '/items/{id}',
        status: 200,
        body: { id: '1', name: 'needed' },
      },
    ];
    const pageResponse = [
      {
        method: 'get',
        path: '/items',
        status: 200,
        body: { items: [{ id: '1', name: 'needed' }], next: null },
      },
    ];

    it('reports that the boundary check can not vary its responses', async () => {
      const result = await check({
        modes: ['boundary'],
        fixtures: { getItemNeedsOverride: { responses } },
      });
      expect(result).toContainEqual({
        kind: 'check-skipped',
        action: 'getItemNeedsOverride',
        check: 'boundary',
      });
    });

    it('reports that the pagination check can not vary them either', async () => {
      const result = await check({
        modes: ['pagination'],
        fixtures: { listNeedsOverride: { responses: pageResponse } },
      });
      expect(result).toContainEqual({
        kind: 'check-skipped',
        action: 'listNeedsOverride',
        check: 'pagination',
        operation: 'v1 GET /items',
      });
    });

    it('says nothing once the action opts out, with a reason', async () => {
      const result = await check({
        modes: ['boundary'],
        fixtures: {
          getItemNeedsOverride: {
            responses,
            responseChecks: { boundary: 'Needs its fixture to run' },
          },
        },
      });
      expect(result.filter(({ action: name }) => name === 'getItemNeedsOverride')).toEqual([]);
    });

    describe('when the fixture covers only some of its operations', () => {
      // Each looks something up that only its fixture answers usefully, then calls another
      // operation it mishandles.
      const lookups: ConnectorSpec = {
        ...connector,
        actions: {
          getItemAfterLookup: action(idInput, async ({ client }, { id }) => {
            const { data: tags } = await client.get<Page['items']>(`${V1}/tags`);
            if (tags[0]?.name !== 'needed') {
              throw new Error('Unexpected tags');
            }
            const { data } = await client.get<{ name: string }>(`${V1}/items/${id}`);
            if (data.name.length > 100) {
              throw new Error(`The name is ${data.name.length} characters long`);
            }
            return data;
          }),
          listAfterLookup: action(noInput, async ({ client }) => {
            const { data: first } = await client.get<{ name: string }>(`${V1}/items/1`);
            if (first.name !== 'needed') {
              throw new Error('Unexpected item');
            }
            const all: Page['items'] = [];
            let cursor: string | undefined;
            for (;;) {
              const { data } = await client.get<Page>(`${V1}/items`, {
                params: { cursor, limit: 5 },
              });
              if (!data.next) {
                return all;
              }
              all.push(...data.items);
              cursor = data.next;
            }
          }),
        },
      };
      const tagsResponse = [
        { method: 'get', path: '/tags', status: 200, body: [{ id: '1', name: 'needed' }] },
      ];

      it('keeps the fixture, and puts the other responses at the bounds', async () => {
        const result = await checkResponseHandling({
          connector: lookups,
          specs,
          pagination,
          modes: ['boundary'],
          fixtures: { getItemAfterLookup: { responses: tagsResponse } },
        });
        expect(result).toEqual([
          {
            kind: 'boundary-failure',
            action: 'getItemAfterLookup',
            message: 'The name is 255 characters long',
          },
        ]);
      });

      it('keeps the fixture, and pages the operations it does not answer', async () => {
        const result = await checkResponseHandling({
          connector: lookups,
          specs,
          pagination,
          modes: ['pagination'],
          fixtures: { listAfterLookup: { responses } },
        });
        expect(result).toContainEqual(
          expect.objectContaining({
            kind: 'pagination-dropped-items',
            action: 'listAfterLookup',
            operation: 'v1 GET /items',
          })
        );
        expect(result.filter(({ kind }) => kind === 'check-skipped')).toEqual([]);
      });
    });

    it('reports nothing for an action that runs without its fixture', async () => {
      const result = await check({
        modes: ['boundary'],
        fixtures: { getItem: { responses } },
      });
      expect(result.filter(({ kind }) => kind === 'check-skipped')).toEqual([]);
    });
  });
});
