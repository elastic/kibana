/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError } from 'axios';
import type { AxiosResponse } from 'axios';
import { omit } from 'lodash';
import type { z } from '@kbn/zod/v4';
import type { ActionContext } from '../../connector_spec';
import { CrowdSecCti } from './crowdsec_cti';
import {
  BatchLookupIpsInputSchema,
  GetFireListInputSchema,
  GetIpReputationInputSchema,
  SearchCtiInputSchema,
} from './types';

const CTI_URL = 'https://cti.api.crowdsec.net/v2';

/**
 * The fields of an address that the actions return. The answer for 1.1.1.1 comes from the tests of
 * CrowdSec's own client, with shorter lists:
 * https://github.com/crowdsecurity/crowdsec/blob/v1.8.3/pkg/cticlient/client_test.go
 * It has no reputation, confidence, background_noise or cves. Those four values come from the
 * example of https://docs.crowdsec.net/u/cti_api/search_queries/.
 */
const REPUTATION = {
  ip: '1.1.1.1',
  reputation: 'malicious',
  confidence: 'high',
  behaviors: [
    {
      name: 'ssh:bruteforce',
      label: 'SSH Bruteforce',
      description: 'IP has been reported for performing brute force on ssh services.',
    },
  ],
  attack_details: [
    {
      name: 'crowdsecurity/ssh-bf',
      label: 'SSH Bruteforce',
      description: 'Detect ssh brute force',
      references: [],
    },
  ],
  background_noise: 'high',
  background_noise_score: 4,
  history: {
    first_seen: '2021-04-18T18:00:00+00:00',
    last_seen: '2022-11-23T13:00:00+00:00',
    full_age: 583,
    days_age: 583,
  },
  scores: {
    overall: { aggressiveness: 2, threat: 2, trust: 1, anomaly: 2, total: 2 },
    last_day: { aggressiveness: 0, threat: 0, trust: 0, anomaly: 2, total: 0 },
    last_week: { aggressiveness: 1, threat: 2, trust: 0, anomaly: 2, total: 1 },
    last_month: { aggressiveness: 3, threat: 2, trust: 0, anomaly: 2, total: 2 },
  },
  classifications: {
    false_positives: [],
    classifications: [
      {
        name: 'profile:many_services',
        label: 'Many Services Exposed',
        description:
          "IP exposes many open port, possibly due to a misconfiguration or because it's a honeypot.",
      },
    ],
  },
  cves: ['CVE-2021-26086'],
  as_name: 'CLOUDFLARENET',
  location: { country: null, city: null, latitude: null, longitude: null },
};

/** The whole answer for 1.1.1.1, with the fields that getIpReputation leaves out. */
const IP_ANSWER = {
  ...REPUTATION,
  ip_range_score: 0,
  ip_range: '1.1.1.0/24',
  as_num: 13335,
  reverse_dns: 'one.one.one.one',
  target_countries: { DE: 33, FR: 25, US: 12 },
  references: [],
};

/**
 * The first entry of the blocklist in the tests of CrowdSec's own client, with shorter lists:
 * https://github.com/crowdsecurity/crowdsec/blob/v1.8.3/pkg/cticlient/testdata/fire-page1.json
 * It has no reputation or confidence. Those two values come from the examples of
 * https://crowdsecurity.github.io/cti-api/v2/swagger.yaml.
 */
const FIRE_ENTRY = {
  ip: '1.2.3.4',
  state: 'validated',
  expiration: '2022-12-11T14:15:47.553000',
  reputation: 'malicious',
  confidence: 'high',
  background_noise_score: 5,
  behaviors: [
    {
      name: 'http:scan',
      label: 'HTTP Scan',
      description:
        'IP has been reported for performing actions related to HTTP vulnerability scanning and discovery.',
    },
  ],
};

const FIRE_ANSWER_ENTRY = {
  ...FIRE_ENTRY,
  ip_range_score: 5,
  ip_range: '1.2.3.0/24',
  as_name: 'AFFINITY-FTL',
  as_num: 3064,
  reverse_dns: 'lsxx.com',
  classifications: { false_positives: [], classifications: [] },
  target_countries: { US: 43, DE: 20, NL: 8 },
  references: [],
};

/** The links of fire-page1.json. The last page of the same tests has no next link. */
const LINKS = {
  first: { href: `${CTI_URL}/fire` },
  self: { href: `${CTI_URL}/fire?page=1&limit=3` },
  next: { href: `${CTI_URL}/fire?page=2&limit=3` },
};
const LAST_LINKS = omit(LINKS, 'next');

const mockGet = jest.fn();
const ctx = { client: { get: mockGet } } as unknown as ActionContext;

/** Runs an action the way the framework does: input through the schema, then the handler. */
const run = async (name: string, input: Record<string, unknown>) => {
  const action = CrowdSecCti.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

const answer = (data: unknown) => mockGet.mockResolvedValueOnce({ status: 200, data });

const httpError = (status: number, data: unknown) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_REQUEST,
    undefined,
    undefined,
    { status, data } as AxiosResponse
  );

/** One input per action, and the path that it reads. */
const CALLS: Array<[string, Record<string, unknown>, string]> = [
  ['getIpReputation', { ip: '1.1.1.1' }, '/smoke/1.1.1.1'],
  ['searchCti', { query: 'as_name:AMAZON-02', since: '1h' }, '/smoke/search'],
  ['getFireList', {}, '/fire'],
  ['batchLookupIps', { ips: ['1.1.1.1', '42.42.42.42'] }, '/smoke'],
];

const accepts = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

describe('CrowdSecCti', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('only reads, for agents and for workflows', () => {
    const rows = Object.entries(CrowdSecCti.actions).map(([name, action]) => [
      name,
      action.isTool,
      action.scope,
    ]);
    expect(rows).toEqual(CALLS.map(([name]) => [name, true, 'read']));
    expect(CrowdSecCti.metadata).toMatchObject({
      id: '.crowdsec_cti',
      displayName: 'CrowdSec CTI',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  it('sends the key in the x-api-key header', () => {
    expect(CrowdSecCti.auth?.types).toEqual([
      expect.objectContaining({
        type: 'api_key_header',
        defaults: { headerField: 'x-api-key' },
      }),
    ]);
  });

  describe('getIpReputation', () => {
    it('returns the fields that tell what the address did', async () => {
      answer(IP_ANSWER);
      await expect(run('getIpReputation', { ip: '1.1.1.1' })).resolves.toStrictEqual({
        found: true,
        ...REPUTATION,
      });
      expect(mockGet.mock.calls).toEqual([[`${CTI_URL}/smoke/1.1.1.1`, { params: undefined }]]);
    });

    it('sends an IPv6 address in one path segment', async () => {
      answer(IP_ANSWER);
      await run('getIpReputation', { ip: '2001:db8::1' });
      expect(mockGet.mock.calls[0][0]).toBe(`${CTI_URL}/smoke/2001%3Adb8%3A%3A1`);
    });

    it('returns found: false for an address that CrowdSec does not know', async () => {
      // The answer of client_test.go for 42.42.42.42.
      mockGet.mockRejectedValueOnce(
        httpError(404, { message: 'IP address information not found' })
      );
      await expect(run('getIpReputation', { ip: '42.42.42.42' })).resolves.toStrictEqual({
        found: false,
        ip: '42.42.42.42',
      });
    });

    it.each([[{}], [{ message: 'Sign in first' }]])(
      'fails when the answer %j has no address',
      async (data) => {
        answer(data);
        await expect(run('getIpReputation', { ip: '1.1.1.1' })).rejects.toThrow(
          'CrowdSec did not say whether it knows 1.1.1.1.'
        );
      }
    );
  });

  describe('searchCti', () => {
    it('sends the query and the page, and returns the number of the next page', async () => {
      answer({ _links: LINKS, items: [IP_ANSWER] });
      await expect(
        run('searchCti', { query: 'as_name:AMAZON-02', since: '4h', page: 3, limit: 20 })
      ).resolves.toStrictEqual({ items: [IP_ANSWER], nextPage: 4 });
      expect(mockGet.mock.calls).toEqual([
        [
          `${CTI_URL}/smoke/search`,
          { params: { query: 'as_name:AMAZON-02', since: '4h', page: 3, limit: 20 } },
        ],
      ]);
    });

    it('returns no next page on the last one', async () => {
      answer({ _links: LAST_LINKS, items: [] });
      await expect(
        run('searchCti', { query: 'as_name:AMAZON-02', since: '4h' })
      ).resolves.toStrictEqual({ items: [], nextPage: null });
    });
  });

  describe('getFireList', () => {
    it('returns the fields that a blocklist needs', async () => {
      answer({ _links: LINKS, items: [FIRE_ANSWER_ENTRY] });
      await expect(run('getFireList', { since: '3d', limit: 3 })).resolves.toStrictEqual({
        items: [FIRE_ENTRY],
        nextPage: 2,
      });
      expect(mockGet.mock.calls).toEqual([
        [`${CTI_URL}/fire`, { params: { since: '3d', page: 1, limit: 3 } }],
      ]);
    });

    it('returns no next page on the last one', async () => {
      answer({ _links: LAST_LINKS, items: [] });
      await expect(run('getFireList', { page: 3 })).resolves.toStrictEqual({
        items: [],
        nextPage: null,
      });
    });
  });

  describe('batchLookupIps', () => {
    it('asks for every address in one call', async () => {
      // The counts of client_test.go: one address is known and the other is not.
      const batch = { total: 1, not_found: 1, items: [IP_ANSWER] };
      answer(batch);
      await expect(
        run('batchLookupIps', { ips: ['1.1.1.1', '42.42.42.42'] })
      ).resolves.toStrictEqual(batch);
      expect(mockGet.mock.calls).toEqual([
        [`${CTI_URL}/smoke`, { params: { ips: '1.1.1.1,42.42.42.42' } }],
      ]);
    });
  });

  describe('errors', () => {
    it.each(CALLS)('%s keeps the error and adds the message of CrowdSec', async (name, input) => {
      const error = httpError(403, { message: 'Forbidden' });
      mockGet.mockRejectedValueOnce(error);
      await expect(run(name, input)).rejects.toBe(error);
      expect(error.message).toBe('Request failed with status code 403: Forbidden');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it.each([
      [429, undefined],
      [502, '<html>Bad gateway</html>'],
    ])('keeps a %s error without a message as it is', async (status, data) => {
      const error = httpError(status, data);
      mockGet.mockRejectedValueOnce(error);
      await expect(run('getIpReputation', { ip: '1.1.1.1' })).rejects.toBe(error);
      expect(error.message).toBe(`Request failed with status code ${status}`);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it.each(CALLS)('%s fails when a web page answers in place of CrowdSec', async (name, input) => {
      answer('<html><title>Sign in</title></html>');
      await expect(run(name, input)).rejects.toThrow(
        'The answer is not a JSON object, so it does not come from the CrowdSec CTI API.'
      );
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['searchCti', { query: 'as_name:AMAZON-02', since: '1h' }, {}],
      ['searchCti', { query: 'as_name:AMAZON-02', since: '1h' }, { items: [] }],
      ['getFireList', {}, {}],
      ['getFireList', {}, { _links: {} }],
    ])('%s with %j fails when the answer is %j', async (name, input, body) => {
      answer(body);
      await expect(run(name, input)).rejects.toThrow(
        'CrowdSec did not return a page of addresses.'
      );
    });

    it.each(CALLS.slice(1))('%s fails on a 404', async (name, input) => {
      mockGet.mockRejectedValueOnce(httpError(404, { message: 'Not Found' }));
      await expect(run(name, input)).rejects.toThrow('Not Found');
    });
  });

  describe('test', () => {
    it('reads the plan of the key, which is not an address lookup', async () => {
      answer({ plan: 'COMMUNITY' });
      await expect(CrowdSecCti.test?.handler(ctx)).resolves.toEqual({});
      expect(CrowdSecCti.test?.enabled).toBe(true);
      expect(mockGet.mock.calls).toEqual([[`${CTI_URL}/info`, { params: undefined }]]);
    });

    it('fails when CrowdSec refuses the key', async () => {
      mockGet.mockRejectedValueOnce(httpError(403, { message: 'Forbidden' }));
      await expect(CrowdSecCti.test?.handler(ctx)).rejects.toThrow('Forbidden');
    });
  });
});

describe('CrowdSec CTI input schemas', () => {
  const SEARCH = { query: 'as_name:AMAZON-02', since: '1h' };

  it.each(['1.2.3.4', '2001:db8::1', '::ffff:192.0.2.10'])('accepts the address %s', (ip) => {
    expect(accepts(GetIpReputationInputSchema, { ip })).toBe(true);
    expect(accepts(BatchLookupIpsInputSchema, { ips: [ip] })).toBe(true);
  });

  it.each(['', '999.1.1.1', 'example.com', '1.2.3.4 ', '1.2.3.0/24', '1.2.3.4,1.1.1.1', '..'])(
    'refuses the address %j',
    (ip) => {
      expect(accepts(GetIpReputationInputSchema, { ip })).toBe(false);
      expect(accepts(BatchLookupIpsInputSchema, { ips: ['1.1.1.1', ip] })).toBe(false);
    }
  );

  it.each([
    [0, false],
    [1, true],
    [50, true],
    [51, false],
  ])('checks a batch of %s addresses', (count, accepted) => {
    expect(accepts(BatchLookupIpsInputSchema, { ips: Array(count).fill('1.1.1.1') })).toBe(
      accepted
    );
  });

  it.each(['30m', '24h', '3d'])('accepts the duration %s', (since) => {
    expect(accepts(SearchCtiInputSchema, { ...SEARCH, since })).toBe(true);
    expect(accepts(GetFireListInputSchema, { since })).toBe(true);
  });

  it.each(['2026-12-27T00:00:00Z', '24', '-1h', '1.5h', '1w', '100000h', ''])(
    'refuses the duration %j',
    (since) => {
      expect(accepts(SearchCtiInputSchema, { ...SEARCH, since })).toBe(false);
      expect(accepts(GetFireListInputSchema, { since })).toBe(false);
    }
  );

  it.each([
    [undefined, false],
    ['', false],
    ['a', true],
    ['a'.repeat(2000), true],
    ['a'.repeat(2001), false],
  ])('checks the query (%#)', (query, accepted) => {
    expect(accepts(SearchCtiInputSchema, { ...SEARCH, query })).toBe(accepted);
  });

  it('needs since for a search, not for the blocklist', () => {
    expect(accepts(SearchCtiInputSchema, { query: SEARCH.query })).toBe(false);
    expect(GetFireListInputSchema.parse({})).toEqual({ page: 1, limit: 50 });
    expect(SearchCtiInputSchema.parse(SEARCH)).toEqual({ ...SEARCH, page: 1, limit: 10 });
  });

  it.each([
    [SearchCtiInputSchema, SEARCH, 100],
    [GetFireListInputSchema, {}, 1000],
  ])('bounds the pages (%#)', (schema, input, maxLimit) => {
    expect(accepts(schema, { ...input, page: 7, limit: maxLimit })).toBe(true);
    expect(accepts(schema, { ...input, limit: maxLimit + 1 })).toBe(false);
    expect(accepts(schema, { ...input, limit: 0 })).toBe(false);
    expect(accepts(schema, { ...input, page: 0 })).toBe(false);
    expect(accepts(schema, { ...input, page: 1.5 })).toBe(false);
  });

  it.each([
    [GetIpReputationInputSchema, { ip: '1.2.3.4' }],
    [SearchCtiInputSchema, SEARCH],
    [GetFireListInputSchema, {}],
    [BatchLookupIpsInputSchema, { ips: ['1.2.3.4'] }],
  ])('refuses unknown keys (%#)', (schema, input) => {
    expect(accepts(schema, input)).toBe(true);
    expect(accepts(schema, { ...input, other: true })).toBe(false);
  });
});
