/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Responder } from '../contract/types';
import { createEmulatorFetch } from './create_emulator_fetch';
import { spec, BASE_URL, json, postJson } from './__fixtures__/items_spec';

describe('createEmulatorFetch', () => {
  describe('with a responder in front of the default chain', () => {
    const CREATED = Symbol('created items');
    // Remembers created items for the run and lists them back; defers the rest to next().
    const remember: Responder = async (operation, request, { state, next }) => {
      const created = (state.get(CREATED) as unknown[] | undefined) ?? [];
      if (operation.id === 'createItem') {
        state.set(CREATED, [...created, request.body]);
        return { statusCode: 201, headers: json, body: request.body };
      }
      if (operation.id === 'listItems') {
        return { statusCode: 200, headers: json, body: created };
      }
      return next();
    };

    it('keeps state across requests until reset, and validates its answers', async () => {
      const { fetch, calls, reset } = createEmulatorFetch({ specs: [spec], respond: remember });

      await fetch(`${BASE_URL}/items`, postJson({ name: 'a' }));
      const listed = await fetch(`${BASE_URL}/items`);
      reset();
      const afterReset = await fetch(`${BASE_URL}/items`);

      expect(await listed.json()).toEqual([{ name: 'a' }]);
      expect(await afterReset.json()).toEqual([]);
      expect(calls).toEqual([
        expect.objectContaining({ operation: 'listItems', status: 200, responseViolations: [] }),
      ]);
    });

    it('sees requests the default chain would answer, which next() then answers', async () => {
      const seen: string[] = [];
      const { fetch, calls } = createEmulatorFetch({
        specs: [spec],
        fixtures: [
          {
            operation: { method: 'get', path: '/items' },
            response: { status: 200, body: [{ name: 'fixture' }] },
          },
        ],
        respond: async (operation, _request, { next }) => {
          seen.push(operation.id);
          return next();
        },
      });

      const response = await fetch(`${BASE_URL}/items`);

      expect(seen).toEqual(['listItems']);
      expect(await response.json()).toEqual([{ name: 'fixture' }]);
      expect(calls[0].responseSource).toBe('fixture');
    });

    it('gives each next() its own copy, so changing it leaves later requests alone', async () => {
      const { fetch } = createEmulatorFetch({
        specs: [spec],
        fixtures: [
          {
            operation: { method: 'get', path: '/items' },
            response: { status: 200, body: [{ name: 'fixture' }] },
          },
        ],
        respond: async (_operation, _request, { next }) => {
          const response = await next();
          (response.body as unknown[]).push({ name: 'added' });
          return response;
        },
      });

      await fetch(`${BASE_URL}/items`);
      const second = await fetch(`${BASE_URL}/items`);

      expect(await second.json()).toEqual([{ name: 'fixture' }, { name: 'added' }]);
    });

    it('reports answers that break the spec', async () => {
      const { fetch, calls } = createEmulatorFetch({
        specs: [spec],
        respond: async () => ({ statusCode: 200, headers: json, body: [{ id: 1 }] }),
      });

      await fetch(`${BASE_URL}/items`);

      expect(calls[0].responseViolations).toEqual([expect.objectContaining({ code: 'required' })]);
    });
  });
});
