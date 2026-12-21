/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { SavedObjectsBulkCreateObject } from '@kbn/core/server';
import type { AuthenticatedUser } from '@kbn/security-plugin/common';
import type { FrameworkRequest } from '../../../framework';
import { bulkCreateAlertNotes } from './bulk_create_alert_notes';

const savedObjectsClient = savedObjectsClientMock.create();
const request = {
  context: { core: Promise.resolve({ savedObjects: { client: savedObjectsClient } }) },
  user: { username: 'elastic' } as AuthenticatedUser,
} as unknown as FrameworkRequest;

const echoBulkCreate = async (objects: Array<SavedObjectsBulkCreateObject<unknown>>) => ({
  saved_objects: objects.map(({ type, attributes, references = [] }, index) => ({
    id: `note-${index}`,
    version: 'v1',
    type,
    attributes,
    references,
  })),
});

const mockAlertsAtLimit = (alertIds: string[]) =>
  savedObjectsClient.find.mockResolvedValue({
    total: 0,
    per_page: 0,
    page: 1,
    saved_objects: [],
    aggregations: { documents: { buckets: alertIds.map((key) => ({ key, doc_count: 100 })) } },
  });

const bulkCreatedBytes = (callIndex: number) =>
  savedObjectsClient.bulkCreate.mock.calls[callIndex][0].reduce(
    (bytes, object) => bytes + Buffer.byteLength(JSON.stringify(object)),
    0
  );

describe('bulkCreateAlertNotes', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockAlertsAtLimit([]);
    savedObjectsClient.bulkCreate.mockImplementation(echoBulkCreate);
  });

  it('creates one unassigned note per alert by the request user', async () => {
    const result = await bulkCreateAlertNotes({
      request,
      noteByAlertId: new Map([
        ['a', 'first'],
        ['b', 'second'],
      ]),
    });

    expect(result.errors).toEqual([]);
    expect(result.created).toEqual([
      expect.objectContaining({
        noteId: 'note-0',
        eventId: 'a',
        note: 'first',
        timelineId: '',
        createdBy: 'elastic',
      }),
      expect.objectContaining({
        noteId: 'note-1',
        eventId: 'b',
        note: 'second',
        timelineId: '',
        createdBy: 'elastic',
      }),
    ]);
    expect(savedObjectsClient.bulkCreate.mock.calls[0][0][0].references).toEqual([
      { type: 'siem-ui-timeline', name: 'timelineId', id: '' },
    ]);
  });

  it('rejects alerts that already have the maximum number of unassigned notes', async () => {
    mockAlertsAtLimit(['full']);

    const result = await bulkCreateAlertNotes({
      request,
      noteByAlertId: new Map([
        ['ok', 'text'],
        ['full', 'text'],
      ]),
    });

    expect(result.created.map(({ eventId }) => eventId)).toEqual(['ok']);
    expect(result.errors).toEqual([
      {
        alert_id: 'full',
        message:
          'Cannot create more than 100 notes per document without associating them to a timeline',
        status_code: 403,
      },
    ]);
  });

  it('reports a note that fails to save without failing the others', async () => {
    savedObjectsClient.bulkCreate.mockImplementation(async (objects) => {
      const { saved_objects: savedObjects } = await echoBulkCreate(objects);
      return {
        saved_objects: savedObjects.map((savedObject, index) =>
          index === 1
            ? {
                ...savedObject,
                error: { error: 'Conflict', message: 'version conflict', statusCode: 409 },
              }
            : savedObject
        ),
      };
    });

    const result = await bulkCreateAlertNotes({
      request,
      noteByAlertId: new Map([
        ['a', 'text'],
        ['b', 'text'],
      ]),
    });

    expect(result.created.map(({ eventId }) => eventId)).toEqual(['a']);
    expect(result.errors).toEqual([
      { alert_id: 'b', message: 'version conflict', status_code: 409 },
    ]);
  });

  it('reports every alert of a failed bulk request', async () => {
    savedObjectsClient.bulkCreate.mockRejectedValue(Boom.serverUnavailable('unavailable'));

    const result = await bulkCreateAlertNotes({
      request,
      noteByAlertId: new Map([
        ['a', 'text'],
        ['b', 'text'],
      ]),
    });

    expect(result.created).toEqual([]);
    expect(result.errors).toEqual([
      { alert_id: 'a', message: 'unavailable', status_code: 503 },
      { alert_id: 'b', message: 'unavailable', status_code: 503 },
    ]);
  });

  it('reports every alert when the note limit cannot be checked', async () => {
    savedObjectsClient.find.mockRejectedValue(Boom.serverUnavailable('unavailable'));

    const result = await bulkCreateAlertNotes({
      request,
      noteByAlertId: new Map([['a', 'text']]),
    });

    expect(result.created).toEqual([]);
    expect(result.errors).toEqual([{ alert_id: 'a', message: 'unavailable', status_code: 503 }]);
    expect(savedObjectsClient.bulkCreate).not.toHaveBeenCalled();
  });

  it('creates many short notes in few bulk requests', async () => {
    const noteByAlertId = new Map(
      Array.from({ length: 2000 }, (_, index): [string, string] => [`alert-${index}`, 'text'])
    );

    const result = await bulkCreateAlertNotes({ request, noteByAlertId });

    expect(result.created).toHaveLength(2000);
    expect(savedObjectsClient.find).toHaveBeenCalledTimes(1);
    expect(savedObjectsClient.bulkCreate).toHaveBeenCalledTimes(2);
  });

  it('waits for the notes to be searchable only once, on the last bulk request', async () => {
    const noteByAlertId = new Map(
      Array.from({ length: 2000 }, (_, index): [string, string] => [`alert-${index}`, 'text'])
    );

    await bulkCreateAlertNotes({ request, noteByAlertId });

    expect(savedObjectsClient.bulkCreate.mock.calls.map(([, options]) => options?.refresh)).toEqual(
      [false, 'wait_for']
    );
  });

  it('splits large notes into bulk requests of at most 10 MB', async () => {
    const largeNote = '€'.repeat(60000);
    const noteByAlertId = new Map(
      Array.from({ length: 200 }, (_, index): [string, string] => [`alert-${index}`, largeNote])
    );

    const result = await bulkCreateAlertNotes({ request, noteByAlertId });

    expect(result.created).toHaveLength(200);
    expect(savedObjectsClient.bulkCreate.mock.calls.length).toBeGreaterThan(1);
    savedObjectsClient.bulkCreate.mock.calls.forEach((_, callIndex) =>
      expect(bulkCreatedBytes(callIndex)).toBeLessThanOrEqual(10 * 1024 * 1024)
    );
  });
});
