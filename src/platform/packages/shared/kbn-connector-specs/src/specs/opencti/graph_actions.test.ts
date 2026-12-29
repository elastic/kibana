/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Opencti } from './opencti';
import {
  connection,
  gqlError,
  httpError,
  INDICATOR_ID,
  LABEL_ID,
  MARKING_ID,
  ok,
  post,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';

const label = { id: LABEL_ID, value: 'kibana-test', color: '#0b64dd' };
const OTHER_LABEL = '5900e709-a606-4c88-8fae-a393d995c885';

describe('OpenCTI label, marking and delete actions', () => {
  resetMocksAroundEachTest();

  describe('listLabels', () => {
    it('returns one page of labels with the cursor of the next page', async () => {
      post.mockResolvedValueOnce(
        ok({
          labels: connection([label], { hasNextPage: true, endCursor: 'WyJsMSJd', globalCount: 2 }),
        })
      );
      await expect(run('listLabels', { search: 'kibana', first: 1 })).resolves.toEqual({
        labels: [label],
        nextCursor: 'WyJsMSJd',
        total: 2,
      });
      expect(sent(0).query).toContain('labels(first: $first, after: $after, search: $search');
      expect(sent(0).variables).toEqual({ first: 1, search: 'kibana' });
    });
  });

  describe('listMarkingDefinitions', () => {
    it('filters on the definition type and returns the page', async () => {
      const marking = {
        id: MARKING_ID,
        definition: 'TLP:GREEN',
        definition_type: 'TLP',
        x_opencti_order: 2,
      };
      post.mockResolvedValueOnce(
        ok({
          markingDefinitions: connection([marking], {
            hasNextPage: false,
            endCursor: 'WyJtMSJd',
            globalCount: 1,
          }),
        })
      );
      await expect(run('listMarkingDefinitions', { definitionType: 'TLP' })).resolves.toEqual({
        markingDefinitions: [marking],
        nextCursor: null,
        total: 1,
      });
      expect(sent(0).variables).toEqual({
        first: 25,
        filters: {
          mode: 'and',
          filterGroups: [],
          filters: [{ key: ['definition_type'], values: ['TLP'], operator: 'eq', mode: 'or' }],
        },
      });
    });

    it('sends no filter group without a definition type', async () => {
      post.mockResolvedValueOnce(
        ok({
          markingDefinitions: connection([], { hasNextPage: false, endCursor: '', globalCount: 0 }),
        })
      );
      await run('listMarkingDefinitions', { search: 'TLP:GREEN' });
      expect(sent(0).variables).toEqual({ first: 25, search: 'TLP:GREEN' });
    });
  });

  describe('addLabel', () => {
    it('adds an object-label ref and returns the labels the object now carries', async () => {
      post.mockResolvedValueOnce(
        ok({
          stixCoreObjectEdit: {
            relationAdd: {
              id: 'ref-1',
              from: {
                id: INDICATOR_ID,
                objectLabel: [
                  { id: LABEL_ID, value: 'kibana-test' },
                  { id: OTHER_LABEL, value: 'hotel-sector' },
                ],
              },
            },
          },
        })
      );
      await expect(
        run('addLabel', { entityId: INDICATOR_ID, labelId: OTHER_LABEL })
      ).resolves.toEqual({
        id: INDICATOR_ID,
        labels: [
          { id: LABEL_ID, value: 'kibana-test' },
          { id: OTHER_LABEL, value: 'hotel-sector' },
        ],
      });
      expect(sent(0).query).toContain('stixCoreObjectEdit(id: $id)');
      expect(sent(0).query).toContain('relationAdd(input: $input)');
      expect(sent(0).variables).toEqual({
        id: INDICATOR_ID,
        input: { toId: OTHER_LABEL, relationship_type: 'object-label' },
      });
    });

    it.each([
      ['a label given by text', { entityId: INDICATOR_ID, labelId: 'kibana-test' }],
      ['an entity id that is not an OpenCTI id', { entityId: '203.0.113.7', labelId: LABEL_ID }],
    ])('refuses %s before any request', (_title, input) => {
      expect(Opencti.actions.addLabel.input.safeParse(input).success).toBe(false);
    });

    it('accepts a label STIX id', () => {
      expect(
        Opencti.actions.addLabel.input.safeParse({
          entityId: `indicator--${INDICATOR_ID}`,
          labelId: `label--${LABEL_ID}`,
        }).success
      ).toBe(true);
    });
  });

  describe('removeLabel', () => {
    it('deletes the object-label ref and returns the remaining labels', async () => {
      post.mockResolvedValueOnce(
        ok({
          stixCoreObjectEdit: {
            relationDelete: {
              id: INDICATOR_ID,
              objectLabel: [{ id: LABEL_ID, value: 'kibana-test' }],
            },
          },
        })
      );
      await expect(
        run('removeLabel', { entityId: INDICATOR_ID, labelId: OTHER_LABEL })
      ).resolves.toEqual({ id: INDICATOR_ID, labels: [{ id: LABEL_ID, value: 'kibana-test' }] });
      expect(sent(0).query).toContain(
        'relationDelete(toId: $toId, relationship_type: $relationshipType)'
      );
      expect(sent(0).variables).toEqual({
        id: INDICATOR_ID,
        toId: OTHER_LABEL,
        relationshipType: 'object-label',
      });
    });
  });

  describe('deleteObject', () => {
    it('deletes the object through stixCoreObjectEdit', async () => {
      post.mockResolvedValueOnce(ok({ stixCoreObjectEdit: { delete: INDICATOR_ID } }));
      await expect(run('deleteObject', { id: INDICATOR_ID })).resolves.toEqual({
        id: INDICATOR_ID,
        deleted: true,
        notFound: false,
      });
      expect(sent(0).query).toContain('stixCoreObjectEdit(id: $id) { delete }');
      expect(sent(0).variables).toEqual({ id: INDICATOR_ID });
    });

    it('reports notFound without failing when OpenCTI has no such object, so a repeated step passes', async () => {
      post.mockResolvedValueOnce(
        gqlError('Cannot delete the object, Stix-Core-Object cannot be found.', 'FUNCTIONAL_ERROR')
      );
      await expect(run('deleteObject', { id: INDICATOR_ID })).resolves.toEqual({
        id: INDICATOR_ID,
        deleted: false,
        notFound: true,
      });
      expect(post).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a relationship', 'relationship--3f08990f-3eaf-4b4a-b180-dc6a9a5c9777'],
      ['a label', `label--${LABEL_ID}`],
      ['a marking definition', `marking-definition--${MARKING_ID}`],
      ['an external reference', 'external-reference--5c7b91e5-ea05-401f-9673-5c64afa943e2'],
    ])('refuses the id of %s, which is not a deletable object', (_title, id) => {
      expect(Opencti.actions.deleteObject.input.safeParse({ id }).success).toBe(false);
    });

    it.each([
      INDICATOR_ID,
      'indicator--5c8199b1-1d87-5581-8529-00573648bf17',
      'file--50e7f8e7-c324-536e-a240-a1a5f0913d5d',
    ])('accepts the object id %s', (id) => {
      expect(Opencti.actions.deleteObject.input.safeParse({ id }).success).toBe(true);
    });

    it.each([
      ['a permission error', 'You are not allowed to do this.', 'FORBIDDEN_ACCESS'],
      ['another functional error', 'Cannot delete a system object', 'FUNCTIONAL_ERROR'],
      ['an internal error', 'Cannot read properties of undefined', 'INTERNAL_SERVER_ERROR'],
    ])('rethrows %s', async (_title, message, code) => {
      post.mockResolvedValueOnce(gqlError(message, code));
      await expect(run('deleteObject', { id: INDICATOR_ID })).rejects.toThrow(
        `deleteObject failed (${code}): ${message}`
      );
    });

    it('rethrows an HTTP failure with its status', async () => {
      post.mockRejectedValueOnce(httpError(502));
      await expect(run('deleteObject', { id: INDICATOR_ID })).rejects.toMatchObject({
        response: { status: 502 },
      });
    });

    it('fails instead of reporting a delete when the URL answers 200 with an HTML page', async () => {
      post.mockResolvedValueOnce({ status: 200, data: '<!DOCTYPE html><html></html>' });
      await expect(run('deleteObject', { id: INDICATOR_ID })).rejects.toThrow(
        'deleteObject failed: OpenCTI did not answer like a GraphQL API'
      );
    });
  });
});
