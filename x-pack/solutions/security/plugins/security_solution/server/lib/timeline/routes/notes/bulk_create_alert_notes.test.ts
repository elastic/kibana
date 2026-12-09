/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../../saved_object/notes/bulk_create_alert_notes', () => ({
  bulkCreateAlertNotes: jest.fn(),
}));
jest.mock('../../utils/common', () => ({
  buildFrameworkRequest: jest.fn().mockResolvedValue({}),
}));

import {
  BULK_CREATE_ALERT_NOTES_LIMIT,
  BULK_CREATE_ALERT_NOTES_URL,
} from '../../../../../common/constants';
import {
  serverMock,
  requestContextMock,
  requestMock,
} from '../../../detection_engine/routes/__mocks__';
import { bulkCreateAlertNotes } from '../../saved_object/notes/bulk_create_alert_notes';
import { bulkCreateAlertNotesRoute } from './bulk_create_alert_notes';
import type { SecuritySolutionEventBus } from '../../../../events/event_bus';

const bulkCreateAlertNotesMock = bulkCreateAlertNotes as jest.Mock;

const createdNote = (alertId: string) => ({
  noteId: `note-${alertId}`,
  version: 'v1',
  eventId: alertId,
  note: 'text',
  createdBy: 'elastic',
});

describe('bulkCreateAlertNotesRoute', () => {
  let server: ReturnType<typeof serverMock.create>;
  let context: ReturnType<typeof requestContextMock.createTools>['context'];
  let eventBus: { emitNoteCreated: jest.Mock };

  const post = (body: object) =>
    server.inject(
      requestMock.create({ method: 'post', path: BULK_CREATE_ALERT_NOTES_URL, body }),
      requestContextMock.convertContext(context)
    );

  beforeEach(() => {
    jest.clearAllMocks();
    server = serverMock.create();
    ({ context } = requestContextMock.createTools());
    eventBus = { emitNoteCreated: jest.fn() };
    bulkCreateAlertNotesRoute(server.router, eventBus as unknown as SecuritySolutionEventBus);
  });

  it('returns created notes and per-alert failures with 200', async () => {
    const result = {
      created: [createdNote('a')],
      errors: [{ alert_id: 'b', message: 'Forbidden', status_code: 403 }],
    };
    bulkCreateAlertNotesMock.mockResolvedValue(result);

    const response = await post({ alert_ids: ['a', 'b'], note: 'text' });

    expect(response.status).toEqual(200);
    expect(response.body).toEqual(result);
    expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith(
      expect.objectContaining({ alertIds: ['a', 'b'], note: 'text' })
    );
  });

  it('emits noteCreated for each created note', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({
      created: [createdNote('a'), createdNote('b')],
      errors: [],
    });

    await post({ alert_ids: ['a', 'b'], note: 'text' });

    expect(eventBus.emitNoteCreated).toHaveBeenCalledTimes(2);
    expect(eventBus.emitNoteCreated).toHaveBeenCalledWith(expect.anything(), {
      noteId: 'note-b',
      createdBy: 'elastic',
      documentId: 'b',
    });
  });

  it('returns 500 when the whole operation throws', async () => {
    bulkCreateAlertNotesMock.mockRejectedValue(new Error('boom'));

    const response = await post({ alert_ids: ['a'], note: 'text' });

    expect(response.status).toEqual(500);
  });

  describe('request validation', () => {
    const validate = (body: object) =>
      server.validate(
        requestMock.create({ method: 'post', path: BULK_CREATE_ALERT_NOTES_URL, body })
      );

    it('rejects more alert ids than the selection limit', () => {
      const alertIds = Array.from(
        { length: BULK_CREATE_ALERT_NOTES_LIMIT + 1 },
        (_, index) => `alert-${index}`
      );

      expect(validate({ alert_ids: alertIds, note: 'text' }).badRequest).toHaveBeenCalled();
    });

    it('accepts exactly the selection limit', () => {
      const alertIds = Array.from(
        { length: BULK_CREATE_ALERT_NOTES_LIMIT },
        (_, index) => `alert-${index}`
      );

      expect(validate({ alert_ids: alertIds, note: 'text' }).badRequest).not.toHaveBeenCalled();
    });

    it('rejects an empty note and an empty id list', () => {
      expect(validate({ alert_ids: ['a'], note: '' }).badRequest).toHaveBeenCalled();
      expect(validate({ alert_ids: [], note: 'text' }).badRequest).toHaveBeenCalled();
    });
  });
});
