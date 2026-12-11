/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { FrameworkRequest } from '../../../framework';
import { createNote } from './saved_object';
import { bulkCreateAlertNotes } from './bulk_create_alert_notes';

jest.mock('./saved_object', () => ({ createNote: jest.fn() }));

const createNoteMock = createNote as jest.MockedFunction<typeof createNote>;
const request = {} as FrameworkRequest;

const noteFor = (alertId: string, text = 'text') => ({
  code: 200,
  message: 'success',
  note: {
    noteId: `note-${alertId}`,
    version: 'v1',
    eventId: alertId,
    note: text,
    timelineId: '',
  },
});

describe('bulkCreateAlertNotes', () => {
  beforeEach(() => {
    createNoteMock.mockReset();
    createNoteMock.mockImplementation(async ({ note }) =>
      noteFor(note.eventId ?? '', note.note ?? '')
    );
  });

  it('creates one independent, unassigned note per alert with that alert note', async () => {
    const result = await bulkCreateAlertNotes({
      request,
      noteByAlertId: new Map([
        ['a', 'first'],
        ['b', 'second'],
      ]),
    });

    expect(createNoteMock).toHaveBeenCalledTimes(2);
    expect(createNoteMock).toHaveBeenCalledWith({
      request,
      noteId: null,
      note: { eventId: 'a', note: 'first', timelineId: '' },
    });
    expect(createNoteMock).toHaveBeenCalledWith({
      request,
      noteId: null,
      note: { eventId: 'b', note: 'second', timelineId: '' },
    });
    expect(result.created.map(({ eventId }) => eventId)).toEqual(['a', 'b']);
    expect(result.errors).toEqual([]);
  });

  it('reports failed alerts with a reason without failing the others', async () => {
    createNoteMock.mockImplementation(async ({ note }) => {
      if (note.eventId === 'full') {
        throw Boom.forbidden('Cannot create more than 100 notes per document');
      }
      return noteFor(note.eventId ?? '');
    });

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
        message: 'Cannot create more than 100 notes per document',
        status_code: 403,
      },
    ]);
  });

  it('processes more alerts than one batch', async () => {
    const noteByAlertId = new Map(
      Array.from({ length: 245 }, (_, index): [string, string] => [`alert-${index}`, 'text'])
    );

    const result = await bulkCreateAlertNotes({ request, noteByAlertId });

    expect(result.created).toHaveLength(245);
  });
});
