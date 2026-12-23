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

import { loggingSystemMock } from '@kbn/core/server/mocks';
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
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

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
    logger = loggingSystemMock.createLogger();
    bulkCreateAlertNotesRoute(
      server.router,
      logger,
      eventBus as unknown as SecuritySolutionEventBus
    );
    mockReadableAlerts(['a', 'b']);
  });

  const mockReadableAlerts = (alertIds: string[]) =>
    context.core.elasticsearch.client.asCurrentUser.search.mockResponse({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
      hits: { hits: alertIds.map((alertId) => ({ _index: 'a', _id: alertId })) },
    });

  it('creates notes only on alerts the user can read and reports the rest as not found', async () => {
    mockReadableAlerts(['a']);
    bulkCreateAlertNotesMock.mockResolvedValue({ created: [createdNote('a')], errors: [] });

    const response = await post({ notes: [{ alert_ids: ['a', 'missing'], note: 'text' }] });

    expect(response.status).toEqual(200);
    expect(context.core.elasticsearch.client.asCurrentUser.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: context.securitySolution.getAppClient().getAlertsIndex(),
        query: { ids: { values: ['a', 'missing'] } },
      })
    );
    expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith(
      expect.objectContaining({ noteByAlertId: new Map([['a', 'text']]) })
    );
    expect(response.body.errors).toEqual([
      { alert_id: 'missing', message: 'Alert not found', status_code: 404 },
    ]);
  });

  it('creates no notes when the user cannot read the alerts index', async () => {
    context.core.elasticsearch.client.asCurrentUser.search.mockRejectedValue(
      Object.assign(new Error('security_exception'), { statusCode: 403 })
    );
    bulkCreateAlertNotesMock.mockResolvedValue({ created: [], errors: [] });

    const response = await post({ notes: [{ alert_ids: ['a', 'b'], note: 'text' }] });

    expect(response.status).toEqual(200);
    expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith(
      expect.objectContaining({ noteByAlertId: new Map() })
    );
    expect(
      response.body.errors.map(({ status_code: code }: { status_code: number }) => code)
    ).toEqual([404, 404]);
  });

  it('logs a note_create audit event for each created note and each failure', async () => {
    mockReadableAlerts(['a', 'b']);
    bulkCreateAlertNotesMock.mockResolvedValue({
      created: [createdNote('a')],
      errors: [{ alert_id: 'b', message: 'Forbidden', status_code: 403 }],
    });

    await post({ notes: [{ alert_ids: ['a', 'b', 'missing'], note: 'text' }] });

    const auditLogger = context.securitySolution.getAuditLogger();
    const outcomes = (auditLogger?.log as jest.Mock).mock.calls.map(([event]) => [
      event.event.action,
      event.event.outcome,
      event.message,
    ]);
    expect(outcomes).toEqual([
      ['note_create', 'success', 'User has created note [id=note-a] on alert [id=a]'],
      ['note_create', 'failure', 'Failed attempt to create a note on alert [id=missing]'],
      ['note_create', 'failure', 'Failed attempt to create a note on alert [id=b]'],
    ]);
  });

  it('returns compact created entries without the note text, and per-alert failures', async () => {
    const errors = [{ alert_id: 'b', message: 'Forbidden', status_code: 403 }];
    bulkCreateAlertNotesMock.mockResolvedValue({ created: [createdNote('a')], errors });

    const response = await post({ notes: [{ alert_ids: ['a', 'b'], note: 'text' }] });

    expect(response.status).toEqual(200);
    expect(response.body).toEqual({ created: [{ alert_id: 'a', note_id: 'note-a' }], errors });
    expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        noteByAlertId: new Map([
          ['a', 'text'],
          ['b', 'text'],
        ]),
      })
    );
  });

  it('creates each entry note on its own alerts', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({ created: [], errors: [] });

    const response = await post({
      notes: [
        { alert_ids: ['a', 'a'], note: 'first' },
        { alert_ids: ['b'], note: 'second' },
      ],
    });

    expect(response.status).toEqual(200);
    expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        noteByAlertId: new Map([
          ['a', 'first'],
          ['b', 'second'],
        ]),
      })
    );
  });

  it('rejects an alert listed in more than one entry', async () => {
    const response = await post({
      notes: [
        { alert_ids: ['a'], note: 'first' },
        { alert_ids: ['b', 'a'], note: 'second' },
      ],
    });

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('Alert [id=a] is listed in more than one notes entry');
    expect(bulkCreateAlertNotesMock).not.toHaveBeenCalled();
  });

  it('rejects entries that together list more alerts than the selection limit', async () => {
    const alertIds = Array.from(
      { length: BULK_CREATE_ALERT_NOTES_LIMIT + 1 },
      (_, index) => `alert-${index}`
    );

    const response = await post({
      notes: [
        { alert_ids: alertIds.slice(0, 1000), note: 'first' },
        { alert_ids: alertIds.slice(1000), note: 'second' },
      ],
    });

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual(
      `notes list more than ${BULK_CREATE_ALERT_NOTES_LIMIT} alerts`
    );
    expect(bulkCreateAlertNotesMock).not.toHaveBeenCalled();
  });

  it('emits noteCreated for each created note', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({
      created: [createdNote('a'), createdNote('b')],
      errors: [],
    });

    await post({ notes: [{ alert_ids: ['a', 'b'], note: 'text' }] });

    expect(eventBus.emitNoteCreated).toHaveBeenCalledTimes(2);
    expect(eventBus.emitNoteCreated).toHaveBeenCalledWith(expect.anything(), {
      noteId: 'note-b',
      createdBy: 'elastic',
      documentId: 'b',
    });
  });

  it('still returns the created notes when emitting noteCreated throws', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({ created: [createdNote('a')], errors: [] });
    eventBus.emitNoteCreated.mockImplementation(() => {
      throw new Error('listener failed');
    });

    const response = await post({ notes: [{ alert_ids: ['a'], note: 'text' }] });

    expect(response.status).toEqual(200);
    expect(response.body.created).toEqual([{ alert_id: 'a', note_id: 'note-a' }]);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('returns 500 when the whole operation throws', async () => {
    bulkCreateAlertNotesMock.mockRejectedValue(new Error('boom'));

    const response = await post({ notes: [{ alert_ids: ['a'], note: 'text' }] });

    expect(response.status).toEqual(500);
  });

  describe('query option', () => {
    const query = { bool: { filter: [{ term: { 'host.name': 'h1' } }] } };
    const mockSearchHits = (count: number) =>
      context.core.elasticsearch.client.asCurrentUser.search.mockResponse({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
        hits: { hits: Array.from({ length: count }, (_, i) => ({ _index: 'a', _id: `q-${i}` })) },
      });

    beforeEach(() => {
      bulkCreateAlertNotesMock.mockResolvedValue({ created: [], errors: [] });
    });

    it('creates notes on the alerts the query matches', async () => {
      mockSearchHits(2);

      const response = await post({ query, note: 'text' });

      expect(response.status).toEqual(200);
      expect(context.core.elasticsearch.client.asCurrentUser.search).toHaveBeenCalledWith(
        expect.objectContaining({ query, size: BULK_CREATE_ALERT_NOTES_LIMIT + 1 })
      );
      expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith(
        expect.objectContaining({
          noteByAlertId: new Map([
            ['q-0', 'text'],
            ['q-1', 'text'],
          ]),
        })
      );
    });

    it('passes runtime fields to the search', async () => {
      mockSearchHits(1);

      await post({
        query,
        note: 'text',
        runtime_fields: { 'custom.field': 'keyword' },
        runtime_mappings: { 'dv.field': { type: 'keyword', script: { source: 'emit("x")' } } },
      });

      const { runtime_mappings: runtimeMappings } =
        context.core.elasticsearch.client.asCurrentUser.search.mock.calls[0][0] ?? {};
      expect(Object.keys(runtimeMappings ?? {}).sort()).toEqual(['custom.field', 'dv.field']);
    });

    it('rejects a query over the limit without creating notes', async () => {
      mockSearchHits(BULK_CREATE_ALERT_NOTES_LIMIT + 1);

      const response = await post({ query, note: 'text' });

      expect(response.status).toEqual(400);
      expect(bulkCreateAlertNotesMock).not.toHaveBeenCalled();
    });

    describe('selector validation', () => {
      const notes = [{ alert_ids: ['a'], note: 'text' }];
      const validate = (body: object) =>
        server.validate(
          requestMock.create({ method: 'post', path: BULK_CREATE_ALERT_NOTES_URL, body })
        );

      it.each([
        ['notes, query and note', { notes, query, note: 'text' }],
        ['notes and query', { notes, query }],
        ['notes and note', { notes, note: 'text' }],
        ['query without note', { query }],
        ['note without query', { note: 'text' }],
        ['an empty body', {}],
      ])('rejects %s with the selector message', (_, body) => {
        expect(validate(body).badRequest).toHaveBeenCalledWith(
          'Either notes, or query with note, must be provided and not both in the same request.'
        );
      });

      it('rejects query-only fields next to notes', () => {
        expect(
          validate({ notes, runtime_fields: { 'custom.field': 'keyword' } }).badRequest
        ).toHaveBeenCalledWith('Unrecognized key: "runtime_fields"');
      });
    });

    describe('runtime field cap across runtime_fields and runtime_mappings', () => {
      const fieldNames = (from: number, to: number) =>
        Array.from({ length: to - from }, (_, i) => `field-${from + i}`);
      const runtimeFields = (names: string[]) =>
        Object.fromEntries(names.map((name) => [name, 'keyword']));
      const runtimeMappings = (names: string[]) =>
        Object.fromEntries(
          names.map((name) => [name, { type: 'keyword', script: { source: 'emit("x")' } }])
        );

      it('rejects more unique names than the cap', async () => {
        const response = await post({
          query,
          note: 'text',
          runtime_fields: runtimeFields(fieldNames(0, 60)),
          runtime_mappings: runtimeMappings(fieldNames(60, 101)),
        });

        expect(response.status).toEqual(400);
        expect(response.body.message).toEqual(
          'A request can hold at most 100 runtime field names.'
        );
        expect(bulkCreateAlertNotesMock).not.toHaveBeenCalled();
      });

      it('counts a name present in both maps once', async () => {
        mockSearchHits(1);

        const response = await post({
          query,
          note: 'text',
          runtime_fields: runtimeFields(fieldNames(0, 60)),
          runtime_mappings: runtimeMappings(fieldNames(20, 100)),
        });

        expect(response.status).toEqual(200);
      });
    });

    it('rejects more than the allowed number of runtime fields', async () => {
      const runtimeFields = Object.fromEntries(
        Array.from({ length: 101 }, (_, i) => [`field-${i}`, 'keyword'])
      );

      const response = await post({ query, note: 'text', runtime_fields: runtimeFields });

      expect(response.status).toEqual(400);
    });
  });

  describe('request validation', () => {
    const validate = (body: object) =>
      server.validate(
        requestMock.create({ method: 'post', path: BULK_CREATE_ALERT_NOTES_URL, body })
      );

    it('rejects more alert ids in one entry than the selection limit', () => {
      const alertIds = Array.from(
        { length: BULK_CREATE_ALERT_NOTES_LIMIT + 1 },
        (_, index) => `alert-${index}`
      );

      expect(
        validate({ notes: [{ alert_ids: alertIds, note: 'text' }] }).badRequest
      ).toHaveBeenCalled();
    });

    it('accepts exactly the selection limit', () => {
      const alertIds = Array.from(
        { length: BULK_CREATE_ALERT_NOTES_LIMIT },
        (_, index) => `alert-${index}`
      );

      expect(
        validate({ notes: [{ alert_ids: alertIds, note: 'text' }] }).badRequest
      ).not.toHaveBeenCalled();
    });

    it('rejects an empty note, an empty id list, and no entries', () => {
      expect(validate({ notes: [{ alert_ids: ['a'], note: '' }] }).badRequest).toHaveBeenCalled();
      expect(validate({ notes: [{ alert_ids: [], note: 'text' }] }).badRequest).toHaveBeenCalled();
      expect(validate({ notes: [] }).badRequest).toHaveBeenCalled();
    });

    it('rejects the single-note body shape', () => {
      expect(validate({ alert_ids: ['a'], note: 'text' }).badRequest).toHaveBeenCalled();
    });
  });
});
