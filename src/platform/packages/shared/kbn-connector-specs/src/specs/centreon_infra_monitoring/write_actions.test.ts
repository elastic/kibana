/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandSent, API_URL, NOT_CONFIRMED, PORTAL_PAGE, responding, run } from './test_helpers';
import { writeActions } from './write_actions';

const host = { hostId: 3, serviceId: null };
const service = { hostId: 2, serviceId: 5 };
const comment = 'Handled by the on-call team';
const dates = { startTime: '2027-01-15T22:00:00Z', endTime: '2027-01-16T00:30:00+01:00' };

interface Case {
  name: string;
  input: Record<string, unknown>;
  method: 'POST' | 'DELETE';
  path: string;
  /** The exact body, or nothing. */
  data?: Record<string, unknown>;
}

const CASES: Case[] = [
  {
    name: 'acknowledge',
    input: { ...host, comment },
    method: 'POST',
    path: '/monitoring/hosts/3/acknowledgements',
    data: {
      comment,
      is_notify_contacts: false,
      is_persistent_comment: true,
      is_sticky: true,
      with_services: false,
    },
  },
  {
    name: 'acknowledge',
    input: { ...host, comment, sticky: false, notifyContacts: true, withServices: true },
    method: 'POST',
    path: '/monitoring/hosts/3/acknowledgements',
    data: {
      comment,
      is_notify_contacts: true,
      is_persistent_comment: true,
      is_sticky: false,
      with_services: true,
    },
  },
  {
    // Centreon refuses with_services for a service.
    name: 'acknowledge',
    input: { ...service, comment },
    method: 'POST',
    path: '/monitoring/hosts/2/services/5/acknowledgements',
    data: {
      comment,
      is_notify_contacts: false,
      is_persistent_comment: true,
      is_sticky: true,
    },
  },
  {
    name: 'removeAcknowledgement',
    input: host,
    method: 'DELETE',
    path: '/monitoring/hosts/3/acknowledgements',
  },
  {
    name: 'removeAcknowledgement',
    input: service,
    method: 'DELETE',
    path: '/monitoring/hosts/2/services/5/acknowledgements',
  },
  {
    // The duration is in seconds: 22:00 to 23:30 in UTC.
    name: 'scheduleDowntime',
    input: { ...host, ...dates, comment, withServices: true },
    method: 'POST',
    path: '/monitoring/hosts/3/downtimes',
    data: {
      start_time: '2027-01-15T22:00:00Z',
      end_time: '2027-01-16T00:30:00+01:00',
      is_fixed: true,
      duration: 5400,
      comment,
      with_services: true,
    },
  },
  {
    name: 'scheduleDowntime',
    input: { ...service, ...dates, comment },
    method: 'POST',
    path: '/monitoring/hosts/2/services/5/downtimes',
    data: {
      start_time: '2027-01-15T22:00:00Z',
      end_time: '2027-01-16T00:30:00+01:00',
      is_fixed: true,
      duration: 5400,
      comment,
    },
  },
  {
    name: 'cancelDowntime',
    input: { downtimeId: 12 },
    method: 'DELETE',
    path: '/monitoring/downtimes/12',
  },
  {
    name: 'runCheck',
    input: host,
    method: 'POST',
    path: '/monitoring/hosts/3/check',
    data: { is_forced: false },
  },
  {
    name: 'runCheck',
    input: service,
    method: 'POST',
    path: '/monitoring/hosts/2/services/5/check',
    data: { is_forced: false },
  },
  {
    name: 'addComment',
    input: { ...host, comment },
    method: 'POST',
    path: '/monitoring/resources/comments',
    data: { resources: [{ type: 'host', id: 3, parent: null, comment, date: null }] },
  },
  {
    // Centreon drops the comment of a service sent without its host.
    name: 'addComment',
    input: { ...service, comment },
    method: 'POST',
    path: '/monitoring/resources/comments',
    data: { resources: [{ type: 'service', id: 5, parent: { id: 2 }, comment, date: null }] },
  },
  {
    name: 'submitResult',
    input: {
      ...service,
      status: 'CRITICAL',
      output: '14 failed logins in 5 minutes',
      performanceData: 'failed=14;5;10',
    },
    method: 'POST',
    path: '/monitoring/hosts/2/services/5/submit',
    data: {
      status: 2,
      output: '14 failed logins in 5 minutes',
      performance_data: 'failed=14;5;10',
    },
  },
  {
    name: 'submitResult',
    input: { ...host, status: 'DOWN', output: 'Host is isolated' },
    method: 'POST',
    path: '/monitoring/hosts/3/submit',
    data: { status: 1, output: 'Host is isolated', performance_data: null },
  },
];

describe('Centreon change actions', () => {
  it.each(CASES)('$name sends $method $path', async ({ name, input, method, path, data }) => {
    const request = commandSent();
    await expect(run(writeActions[name], request, input)).resolves.toEqual({ accepted: true });
    // Centreon refuses a body with a missing key or with one that it doesn't know.
    expect(request.mock.calls).toStrictEqual([
      [{ method, url: `${API_URL}${path}`, ...(data && { data }) }],
    ]);
  });

  it.each(CASES)(
    '$name on $path fails when a portal responds in place of Centreon',
    async (test) => {
      const request = responding(200, PORTAL_PAGE);
      await expect(run(writeActions[test.name], request, test.input)).rejects.toThrow(
        NOT_CONFIRMED
      );
      expect(request).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ['UP', host, 0],
    ['DOWN', host, 1],
    ['OK', service, 0],
    ['WARNING', service, 1],
    ['CRITICAL', service, 2],
    ['UNKNOWN', service, 3],
  ])('submitResult sends %s as the number of Centreon', async (status, target, code) => {
    const request = commandSent();
    await run(writeActions.submitResult, request, { ...target, status, output: 'Test' });
    expect(request.mock.calls[0][0].data.status).toBe(code);
  });
});
