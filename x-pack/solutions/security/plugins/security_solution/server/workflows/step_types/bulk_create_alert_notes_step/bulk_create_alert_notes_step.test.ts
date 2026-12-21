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
          { note_id: 'n-a', alert_id: 'a' },
          { note_id: 'n-b', alert_id: 'b' },
        ],
        errors: [],
      },
    });

    const result = await bulkCreateAlertNotesStepDefinition.handler(context);

    expect(callKibanaApi).toHaveBeenCalledWith({
      method: 'POST',
      path: BULK_CREATE_ALERT_NOTES_URL,
      headers: { 'elastic-api-version': '2023-10-31' },
      body: { notes: [{ alert_ids: ['a', 'b'], note: 'Triaged' }] },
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
        created: [{ note_id: 'n-a', alert_id: 'a' }],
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

  it('sends the whole selection in one request, each alert once', async () => {
    const alertIds = Array.from({ length: 2000 }, (_, i) => `alert-${i}`);
    context.input.alert_ids = [...alertIds, ...alertIds.slice(0, 10)];
    callKibanaApi.mockResolvedValue({
      status: 200,
      headers: {},
      body: { created: [], errors: [] },
    });

    await bulkCreateAlertNotesStepDefinition.handler(context);

    expect(callKibanaApi).toHaveBeenCalledTimes(1);
    expect(callKibanaApi.mock.calls[0][0].body.notes[0].alert_ids).toEqual(alertIds);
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
