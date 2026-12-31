/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readActions } from './read_actions';
import { API_URL, responding, run } from './test_helpers';

const NOW = '2026-12-29T03:00:32.500Z';

const meta = (total: number) => ({
  page: 1,
  limit: 20,
  search: {},
  sort_by: {},
  total,
});
const EMPTY_PAGE = { result: [], meta: meta(0) };

/** The parameters of the only request, with the JSON texts read back. */
const sentParams = (request: jest.Mock) => {
  expect(request).toHaveBeenCalledTimes(1);
  const { params } = request.mock.calls[0][0];
  return Object.fromEntries(
    Object.entries(params as Record<string, unknown>)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name, typeof value === 'string' ? JSON.parse(value) : value])
  );
};

// The responses of Centreon 26.10.3, shortened.
const LISTED_SERVICE = {
  uuid: 'h2-s3',
  id: 3,
  type: 'service',
  name: 'Disk-/',
  host_id: 2,
  service_id: 3,
  parent: { id: 2, name: 'web01', type: 'host', fqdn: '192.0.2.1' },
  status: { code: 2, name: 'CRITICAL', severity_code: 1 },
  is_in_downtime: false,
  is_acknowledged: false,
  has_passive_checks_enabled: true,
  last_status_change: '2026-12-29T02:54:16+00:00',
  tries: '1/1 (H)',
  information: 'CRITICAL: Disk / used 96.40%, 3.6 GB free',
};
const POLLER_ID = Number('396132817630662302');
const HOST_DETAIL = {
  uuid: 'h3',
  id: 3,
  name: 'web02',
  type: 'host',
  fqdn: '192.0.2.10',
  status: { name: 'DOWN', code: 1, severity_code: 1 },
  in_downtime: false,
  acknowledged: false,
  performance_data: '',
  information: 'CRITICAL - 192.0.2.10: Host unreachable\n',
  passive_checks: true,
  active_checks: true,
  acknowledgement: null,
  downtimes: [],
  last_check: '2026-12-29T02:54:26+00:00',
};
const LINKS = { endpoints: { details: '/centreon/api/latest/monitoring/resources/hosts/3' } };

describe('Centreon read actions', () => {
  describe('listResources', () => {
    const list = readActions.listResources;

    it('reads hosts and services, the most recent change first, without a search', async () => {
      const request = responding(200, EMPTY_PAGE);
      await run(list, request, {});
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'GET',
        url: `${API_URL}/monitoring/resources`,
      });
      expect(sentParams(request)).toEqual({
        types: ['host', 'service'],
        sort_by: { last_status_change: 'DESC' },
        limit: 20,
        page: 1,
      });
    });

    it.each([
      [{ hostName: 'web01' }, { 'h.name': { $eq: 'web01' } }],
      [{ hostNameContains: 'web' }, { 'h.name': { $lk: '%web%' } }],
      [
        { hostAddress: '192.0.2.10' },
        { $or: [{ fqdn: { $eq: '192.0.2.10' } }, { 'h.address': { $eq: '192.0.2.10' } }] },
      ],
      [{ serviceName: 'Disk-/' }, { 's.description': { $eq: 'Disk-/' } }],
    ])('searches with %j', async (input, condition) => {
      const request = responding(200, EMPTY_PAGE);
      await run(list, request, input);
      expect(sentParams(request).search).toEqual({ $and: [condition] });
    });

    // Centreon reads only the first operator of a field, so each condition is an object of its own.
    it('applies every search condition together', async () => {
      const request = responding(200, EMPTY_PAGE);
      await run(list, request, { hostName: 'web01', hostNameContains: 'web', serviceName: 'Cpu' });
      expect(sentParams(request).search).toEqual({
        $and: [
          { 'h.name': { $eq: 'web01' } },
          { 'h.name': { $lk: '%web%' } },
          { 's.description': { $eq: 'Cpu' } },
        ],
      });
    });

    it('sends the other filters as lists', async () => {
      const request = responding(200, EMPTY_PAGE);
      await run(list, request, {
        types: ['service'],
        states: ['unhandled_problems', 'in_downtime'],
        statuses: ['WARNING', 'CRITICAL'],
        hostGroupNames: ['Web servers'],
        limit: 50,
        page: 2,
      });
      expect(sentParams(request)).toEqual({
        types: ['service'],
        states: ['unhandled_problems', 'in_downtime'],
        statuses: ['WARNING', 'CRITICAL'],
        hostgroup_names: ['Web servers'],
        sort_by: { last_status_change: 'DESC' },
        limit: 50,
        page: 2,
      });
    });

    it('leaves out the links, the icon, and the extra data of each resource', async () => {
      const page = {
        result: [{ ...LISTED_SERVICE, links: LINKS, icon: null, extra: [] }],
        meta: { ...meta(1), is_approximate: false },
      };
      await expect(run(list, responding(200, page), {})).resolves.toEqual({
        result: [LISTED_SERVICE],
        meta: { ...meta(1), is_approximate: false },
      });
    });
  });

  describe('getResource', () => {
    const get = readActions.getResource;

    it.each([
      [{ hostId: 3, serviceId: null }, '/monitoring/resources/hosts/3'],
      [{ hostId: 3, serviceId: 5 }, '/monitoring/resources/hosts/3/services/5'],
    ])('reads %j', async (input, path) => {
      const request = responding(200, HOST_DETAIL);
      await expect(run(get, request, input)).resolves.toEqual(HOST_DETAIL);
      expect(request.mock.calls).toEqual([[{ method: 'GET', url: `${API_URL}${path}` }]]);
    });

    it('leaves out the check command, which can hold a password, and what an agent cannot use', async () => {
      const acknowledgement = { id: 1, author_name: 'admin', comment: 'Handled', is_sticky: true };
      const downtime = { id: 9, comment: 'Patching', start_time: '2026-12-29T03:00:13+00:00' };
      const detail = {
        ...HOST_DETAIL,
        links: LINKS,
        icon: { id: null, name: '', url: '' },
        command_line: '/usr/lib/nagios/plugins/check_http -a monitoring:secret',
        acknowledgement: { ...acknowledgement, poller_id: POLLER_ID },
        downtimes: [
          { ...downtime, poller_id: POLLER_ID },
          { ...downtime, id: 10, poller_id: POLLER_ID },
        ],
      };
      await expect(
        run(get, responding(200, detail), { hostId: 3, serviceId: null })
      ).resolves.toEqual({
        ...HOST_DETAIL,
        acknowledgement,
        downtimes: [downtime, { ...downtime, id: 10 }],
      });
    });

    it('leaves out the check command of the host of a service', async () => {
      const parent = { id: 3, name: 'web02', type: 'host' };
      const detail = {
        ...HOST_DETAIL,
        parent: {
          ...parent,
          command_line: '/usr/lib/nagios/plugins/check_http -a monitoring:secret',
        },
      };
      await expect(run(get, responding(200, detail), { hostId: 3, serviceId: 5 })).resolves.toEqual(
        { ...HOST_DETAIL, parent }
      );
    });
  });

  describe('getTimeline', () => {
    const timeline = readActions.getTimeline;
    const page = {
      result: [
        {
          id: 63,
          type: 'comment',
          date: '2026-12-29T03:04:12+00:00',
          content: 'Ticket INC-42 opened',
          contact: { id: 1, name: 'admin' },
          status: null,
          tries: null,
        },
      ],
      meta: meta(1),
    };

    it.each([
      [{ hostId: 4, serviceId: null }, '/monitoring/hosts/4/timeline'],
      [{ hostId: 2, serviceId: 5 }, '/monitoring/hosts/2/services/5/timeline'],
    ])('reads the history of %j', async (input, path) => {
      const request = responding(200, page);
      await expect(run(timeline, request, input)).resolves.toEqual(page);
      expect(request.mock.calls[0][0]).toMatchObject({ method: 'GET', url: `${API_URL}${path}` });
      expect(sentParams(request)).toEqual({ limit: 20, page: 1 });
    });

    it('keeps one type of entry', async () => {
      const request = responding(200, page);
      await run(timeline, request, { hostId: 4, serviceId: null, type: 'comment', limit: 5 });
      expect(sentParams(request)).toEqual({
        search: { type: { $eq: 'comment' } },
        limit: 5,
        page: 1,
      });
    });
  });

  describe('listDowntimes', () => {
    const list = readActions.listDowntimes;
    const nowInSeconds = 1798513232;
    const planned = [{ is_cancelled: { $neq: 1 } }, { end_time: { $gt: nowInSeconds } }];

    beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(NOW)));
    afterEach(() => jest.useRealTimers());

    it.each([
      [{}, planned],
      [{ hostId: 4 }, [{ 'host.id': { $eq: 4 } }, ...planned]],
    ])('reads the planned and running downtimes for %j', async (input, conditions) => {
      const request = responding(200, EMPTY_PAGE);
      await run(list, request, input);
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'GET',
        url: `${API_URL}/monitoring/downtimes`,
      });
      expect(sentParams(request)).toEqual({ search: { $and: conditions }, limit: 20, page: 1 });
    });

    it('leaves out the internal fields of each downtime', async () => {
      const downtime = {
        id: 1,
        host_id: 4,
        service_id: 0,
        start_time: '2026-12-29T03:00:13+00:00',
        end_time: '2026-12-29T04:00:13+00:00',
        author_name: 'admin',
        comment: 'Patching',
        is_cancelled: false,
        is_started: true,
      };
      const page = {
        result: [
          {
            ...downtime,
            internal_id: 1,
            poller_id: POLLER_ID,
            max_date: '2099-12-31T23:59:00+00:00',
          },
        ],
        meta: meta(1),
      };
      await expect(run(list, responding(200, page), {})).resolves.toEqual({
        result: [downtime],
        meta: meta(1),
      });
    });
  });

  describe('listHostGroups', () => {
    const list = readActions.listHostGroups;
    const page = { result: [{ id: 2, name: 'Linux servers' }], meta: meta(1) };

    it('reads the groups without their hosts', async () => {
      const request = responding(200, page);
      await expect(run(list, request, {})).resolves.toEqual(page);
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'GET',
        url: `${API_URL}/monitoring/hostgroups`,
      });
      expect(sentParams(request)).toEqual({ show_host: false, limit: 20, page: 1 });
    });

    it('searches a part of the name', async () => {
      const request = responding(200, page);
      await run(list, request, { nameContains: 'linux' });
      expect(sentParams(request).search).toEqual({ name: { $lk: '%linux%' } });
    });
  });

  describe('listMonitoringServers', () => {
    it('shows a stopped engine, without an ID that JavaScript cannot hold', async () => {
      const server = {
        name: 'Central',
        address: '192.0.2.5',
        is_running: false,
        last_alive: 1798513961,
        version: '26.10.3',
      };
      const request = responding(200, {
        result: [{ id: POLLER_ID, ...server }],
        meta: meta(1),
      });
      await expect(run(readActions.listMonitoringServers, request, {})).resolves.toEqual({
        result: [server],
        meta: meta(1),
      });
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'GET',
        url: `${API_URL}/monitoring/servers`,
      });
      expect(sentParams(request)).toEqual({ limit: 20, page: 1 });
    });
  });

  it.each([
    ['listResources', {}],
    ['getResource', { hostId: 3, serviceId: null }],
    ['listDowntimes', {}],
    ['listMonitoringServers', {}],
  ])('%s fails when the response has no list', async (name, input) => {
    await expect(run(readActions[name], responding(200, {}), input)).rejects.toThrow(
      'Centreon did not return an API response.'
    );
  });
});
