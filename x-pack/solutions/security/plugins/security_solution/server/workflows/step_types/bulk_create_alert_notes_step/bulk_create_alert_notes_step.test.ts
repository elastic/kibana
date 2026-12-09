/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import {
  BULK_CREATE_ALERT_NOTES_LIMIT,
  BULK_CREATE_ALERT_NOTES_URL,
} from '../../../../common/constants';
import {
  bulkCreateAlertNotesInputSchema,
  type bulkCreateAlertNotesInputSchema as InputSchema,
} from '../../../../common/workflows/step_types/bulk_create_alert_notes_step/bulk_create_alert_notes_step_common';
import { bulkCreateAlertNotesStepDefinition } from './bulk_create_alert_notes_step';

describe('bulkCreateAlertNotesStepDefinition', () => {
  let callKibanaApi: jest.Mock;
  let context: StepHandlerContext<typeof InputSchema>;

  beforeEach(() => {
    callKibanaApi = jest.fn();
    context = {
      input: { text: 'Triaged', alert_ids: ['a', 'b'] },
      contextManager: { callKibanaApi },
    } as unknown as StepHandlerContext<typeof InputSchema>;
  });

  it('calls the bulk route and lists the created notes', async () => {
    callKibanaApi.mockResolvedValue({
      status: 200,
      headers: {},
      body: {
        created: [
          { noteId: 'n-a', eventId: 'a' },
          { noteId: 'n-b', eventId: 'b' },
        ],
        errors: [],
      },
    });

    const result = await bulkCreateAlertNotesStepDefinition.handler(context);

    expect(callKibanaApi).toHaveBeenCalledWith({
      method: 'POST',
      path: BULK_CREATE_ALERT_NOTES_URL,
      headers: { 'elastic-api-version': '1' },
      body: { alert_ids: ['a', 'b'], note: 'Triaged' },
    });
    expect(result.output).toEqual({
      success: true,
      created: [
        { note_id: 'n-a', alert_id: 'a' },
        { note_id: 'n-b', alert_id: 'b' },
      ],
      failed: [],
      message: 'Created 2 notes, 0 alerts failed',
    });
  });

  it('reports a partial failure without failing the step', async () => {
    callKibanaApi.mockResolvedValue({
      status: 200,
      headers: {},
      body: {
        created: [{ noteId: 'n-a', eventId: 'a' }],
        errors: [{ alert_id: 'b', message: 'Too many notes', status_code: 403 }],
      },
    });

    const result = await bulkCreateAlertNotesStepDefinition.handler(context);

    expect(result.output).toEqual({
      success: false,
      created: [{ note_id: 'n-a', alert_id: 'a' }],
      failed: [{ alert_id: 'b', message: 'Too many notes' }],
      message: 'Created 1 note, 1 alert failed',
    });
  });

  it('splits large selections into batches of 100 alerts', async () => {
    const alertIds = Array.from({ length: 250 }, (_, i) => `alert-${i}`);
    context.input.alert_ids = alertIds;
    callKibanaApi.mockImplementation(({ body }: { body: { alert_ids: string[] } }) =>
      Promise.resolve({
        status: 200,
        headers: {},
        body: {
          created: body.alert_ids.map((id) => ({ noteId: `n-${id}`, eventId: id })),
          errors: [],
        },
      })
    );

    const result = await bulkCreateAlertNotesStepDefinition.handler(context);

    expect(callKibanaApi.mock.calls.map(([{ body }]) => body.alert_ids.length)).toEqual([
      100, 100, 50,
    ]);
    expect(result.output?.created).toHaveLength(250);
  });

  it('sends each alert once across batches', async () => {
    const alertIds = Array.from({ length: 150 }, (_, i) => `alert-${i}`);
    context.input.alert_ids = [...alertIds, ...alertIds];
    callKibanaApi.mockResolvedValue({
      status: 200,
      headers: {},
      body: { created: [], errors: [] },
    });

    await bulkCreateAlertNotesStepDefinition.handler(context);

    expect(callKibanaApi.mock.calls.flatMap(([{ body }]) => body.alert_ids)).toEqual(alertIds);
  });

  it('keeps earlier results and reports the alerts of a rejected batch as failed', async () => {
    context.input.alert_ids = Array.from({ length: 150 }, (_, i) => `alert-${i}`);
    callKibanaApi
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        body: { created: [{ noteId: 'n-0', eventId: 'alert-0' }], errors: [] },
      })
      .mockRejectedValueOnce(new Error('Network error'));

    const result = await bulkCreateAlertNotesStepDefinition.handler(context);

    expect(result.output?.success).toBe(false);
    expect(result.output?.created).toEqual([{ note_id: 'n-0', alert_id: 'alert-0' }]);
    expect(result.output?.failed).toHaveLength(50);
    expect(result.output?.failed[0]).toEqual({
      alert_id: 'alert-100',
      message: 'Network error',
    });
  });

  it('fails the step when the route rejects the request', async () => {
    callKibanaApi.mockRejectedValue(
      new KibanaApiCallError({
        status: 403,
        headers: {},
        body: { message: 'Forbidden' },
        message: 'HTTP 403: Forbidden',
      })
    );

    await expect(bulkCreateAlertNotesStepDefinition.handler(context)).rejects.toBeInstanceOf(
      ExecutionError
    );
  });

  it('accepts up to the route selection limit', () => {
    const alertIds = (count: number) => Array.from({ length: count }, (_, i) => `alert-${i}`);

    expect(
      bulkCreateAlertNotesInputSchema.safeParse({
        text: 'x',
        alert_ids: alertIds(BULK_CREATE_ALERT_NOTES_LIMIT),
      }).success
    ).toBe(true);
    expect(
      bulkCreateAlertNotesInputSchema.safeParse({
        text: 'x',
        alert_ids: alertIds(BULK_CREATE_ALERT_NOTES_LIMIT + 1),
      }).success
    ).toBe(false);
  });
});
