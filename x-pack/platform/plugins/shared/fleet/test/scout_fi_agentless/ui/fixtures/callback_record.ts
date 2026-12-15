/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';

/** The record route: creation (POST), the poll (GET by id) and retirement (DELETE by id). */
export const callbacksRoute = /\/internal\/fleet\/iac_provisioner\/callbacks(\/[^/?]+)?(\?.*)?$/;
export const callbackAvailabilityRoute = '**/internal/fleet/iac_provisioner/callback_availability';
/** The public Kibana URL the availability answer carries; the stack reports to it. */
export const publicKibanaUrl = 'https://kibana.example.com';
export const callbackToken = 'test-token';
/** Where the stack is told to report for a record. */
export const callbackUrlFor = (recordId: string) =>
  `${publicKibanaUrl}/api/fleet/iac_provisioner/callbacks/${recordId}`;

export type CallbackRecordStatus = 'pending' | 'receiving' | 'received';

/** What the stack reports: the identity the report is for, and the ARNs it carries. */
export interface CallbackReport {
  cloud_connector_id: string;
  role_arn: string;
  stack_arn: string;
}

export interface CallbackRecordMock {
  /** What the poll answers. The test moves it on, then waits for the page to show it. */
  status: CallbackRecordStatus;
  /** The bodies of the records the page created, in order. The latest is `callback-<n>`. */
  created: Array<Record<string, unknown>>;
  /** The ids of the records the page retired, in order. */
  cancelled: string[];
  /** How many times the page has polled a record. */
  polls: number;
  /** The id of the latest record the page created. */
  latestId: () => string;
}

/** Kibana says the stack can report back to it. */
export async function mockCallbackAvailable(page: ScoutPage) {
  await page.route(callbackAvailabilityRoute, (route) =>
    route.fulfill({ json: { available: true, kibana_url: publicKibanaUrl } })
  );
}

/**
 * Answers the callback record the page creates at Launch and polls afterwards, with the status
 * the test sets. Once the record is received the answer carries `report`, and `onReceived` runs
 * once, to do what the server does with the report: add the identity the stack created, or
 * record the template on the identity whose stack was updated. With `createStatus` the record
 * cannot be created and Launch fails.
 */
export async function mockCallbackRecord(
  page: ScoutPage,
  {
    report,
    onReceived,
    createStatus,
  }: { report: CallbackReport; onReceived?: () => void; createStatus?: number }
): Promise<CallbackRecordMock> {
  const mock: CallbackRecordMock = {
    status: 'pending',
    created: [],
    cancelled: [],
    polls: 0,
    latestId: () => `callback-${mock.created.length}`,
  };
  let reported = false;
  await page.route(callbacksRoute, async (route, request) => {
    const base = {
      provider: 'aws',
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      connector_name: 'Callback identity',
    };
    if (request.method() === 'POST') {
      if (createStatus !== undefined) {
        await route.fulfill({
          status: createStatus,
          json: { statusCode: createStatus, message: 'The record could not be created' },
        });
        return;
      }
      mock.created.push((request.postDataJSON() as Record<string, unknown>) ?? {});
      await route.fulfill({
        json: { item: { ...base, id: mock.latestId(), status: 'pending' }, token: callbackToken },
      });
      return;
    }
    const id = new URL(request.url()).pathname.split('/').pop() ?? '';
    if (request.method() === 'DELETE') {
      mock.cancelled.push(id);
      await route.fulfill({ json: { item: { ...base, id, status: 'cancelled' } } });
      return;
    }
    mock.polls += 1;
    if (mock.status === 'received' && !reported) {
      reported = true;
      onReceived?.();
    }
    await route.fulfill({
      json: {
        item: {
          ...base,
          id,
          status: mock.status,
          ...(mock.status === 'received' && { ...report, received_at: new Date().toISOString() }),
        },
      },
    });
  });
  return mock;
}
