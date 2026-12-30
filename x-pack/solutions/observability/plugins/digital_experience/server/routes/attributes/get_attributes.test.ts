/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { LOCAL_INDICES } from '../../../common/indices';
import { runEsql } from '../../lib/esql';
import type { ApplicationSearch } from '../application_tab_route';
import {
  ATTRIBUTE_FIELDS_SPAN_NAME,
  ATTRIBUTE_SESSIONS_SPAN_NAME,
  ATTRIBUTE_VALUES_SPAN_NAME,
  getAttributes,
  MAX_ATTRIBUTE_CANDIDATES,
} from './get_attributes';

jest.mock('../../lib/esql', () => ({
  ...jest.requireActual('../../lib/esql'),
  runEsql: jest.fn(),
}));

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const HOUR = 3_600_000;

const BRAND = 'attributes.elastic.attributes.brand';
const REGION = 'attributes.elastic.attributes.region';
const PLAN = 'attributes.elastic.user.attributes.plan';

const fieldCaps = jest.fn();
const search = {
  serviceName: 'shop',
  start: T0,
  end: T0 + 24 * HOUR,
  indices: LOCAL_INDICES,
  esClient: { fieldCaps },
} as unknown as ApplicationSearch;

const options = { size: 10, valueSize: 5 };
const read = (overrides: Partial<typeof options> = {}) =>
  getAttributes({ ...search, ...options, ...overrides });

describe('getAttributes', () => {
  const valueQueries: string[] = [];
  let sessionsByColumn: Record<string, number>;
  let valuesByField: Record<string, Array<{ value: string; sessions: number }>>;

  beforeEach(() => {
    valueQueries.length = 0;
    fieldCaps.mockResolvedValue({
      fields: {
        [BRAND]: { keyword: {} },
        [REGION]: { keyword: {} },
        [PLAN]: { keyword: {} },
      },
    });
    sessionsByColumn = { sessions_0: 40, sessions_1: 25, sessions_2: 10 };
    valuesByField = {
      [BRAND]: [
        { value: 'acme-outlet', sessions: 30 },
        { value: 'acme-direct', sessions: 10 },
      ],
      [REGION]: [{ value: 'eu-west', sessions: 25 }],
      [PLAN]: [{ value: 'pro', sessions: 10 }],
    };
    jest
      .mocked(runEsql)
      .mockImplementation(async (_client, operationName, query: ComposerQuery) => {
        const text = query.toRequest().query;
        if (operationName === ATTRIBUTE_SESSIONS_SPAN_NAME) {
          return [sessionsByColumn] as never;
        }
        valueQueries.push(text);
        const field = Object.keys(valuesByField).find((candidate) =>
          text.includes(`\`${candidate}\``)
        );
        return (field ? valuesByField[field] : []) as never;
      });
  });

  afterEach(() => {
    jest.mocked(runEsql).mockReset();
    fieldCaps.mockReset();
  });

  it('lists the attributes of the most sessions first, with their namespace, field and values', async () => {
    const { serviceName, attributes } = await read();

    expect(serviceName).toBe('shop');
    expect(attributes).toEqual([
      {
        key: 'brand',
        namespace: 'custom',
        field: BRAND,
        sessions: 40,
        values: [
          { value: 'acme-outlet', sessions: 30 },
          { value: 'acme-direct', sessions: 10 },
        ],
      },
      {
        key: 'region',
        namespace: 'custom',
        field: REGION,
        sessions: 25,
        values: [{ value: 'eu-west', sessions: 25 }],
      },
      {
        key: 'plan',
        namespace: 'user',
        field: PLAN,
        sessions: 10,
        values: [{ value: 'pro', sessions: 10 }],
      },
    ]);
  });

  it('looks for the fields of both namespaces in the period of the search only', async () => {
    await read();

    expect(fieldCaps).toHaveBeenCalledWith(
      ATTRIBUTE_FIELDS_SPAN_NAME,
      expect.objectContaining({
        index: LOCAL_INDICES.telemetryLogs,
        fields: ['attributes.elastic.attributes.*', 'attributes.elastic.user.attributes.*'],
        index_filter: expect.objectContaining({ bool: expect.anything() }),
      })
    );
  });

  it('leaves out an attribute that no session of the application has', async () => {
    sessionsByColumn = { sessions_0: 0, sessions_1: 25, sessions_2: 0 };

    const { attributes } = await read();

    expect(attributes.map(({ key }) => key)).toEqual(['region']);
  });

  it('lists as many attributes as `size`, and asks for as many values as `valueSize`', async () => {
    const { attributes } = await read({ size: 2, valueSize: 3 });

    expect(attributes.map(({ key }) => key)).toEqual(['brand', 'region']);
    expect(valueQueries).toHaveLength(2);
    valueQueries.forEach((query) => expect(query).toContain('LIMIT 3'));
  });

  it('breaks a tie between attributes by key', async () => {
    sessionsByColumn = { sessions_0: 7, sessions_1: 7, sessions_2: 7 };

    const { attributes } = await read();

    expect(attributes.map(({ key }) => key)).toEqual(['brand', 'plan', 'region']);
  });

  it('leaves out a field that indices map with different types, and one that is not a value', async () => {
    fieldCaps.mockResolvedValue({
      fields: {
        [BRAND]: { keyword: {}, long: {} },
        [REGION]: { keyword: {} },
        'attributes.elastic.attributes.nested': { object: {} },
        'attributes.elastic.attributes.': { keyword: {} },
      },
    });
    sessionsByColumn = { sessions_0: 25 };

    const { attributes } = await read();

    expect(attributes.map(({ field }) => field)).toEqual([REGION]);
  });

  it('keeps the unmapped part of a field out of its types', async () => {
    fieldCaps.mockResolvedValue({ fields: { [BRAND]: { keyword: {}, unmapped: {} } } });
    sessionsByColumn = { sessions_0: 3 };

    const { attributes } = await read();

    expect(attributes.map(({ key }) => key)).toEqual(['brand']);
  });

  it('reads no sessions when no index has an attribute', async () => {
    fieldCaps.mockResolvedValue({ fields: {} });

    expect(await read()).toEqual({ serviceName: 'shop', attributes: [] });
    expect(runEsql).not.toHaveBeenCalled();
  });

  it('counts the sessions of no more than the candidates a mapping can hold', async () => {
    fieldCaps.mockResolvedValue({
      fields: Object.fromEntries(
        Array.from({ length: MAX_ATTRIBUTE_CANDIDATES + 30 }, (_, index) => [
          `attributes.elastic.attributes.key_${String(index).padStart(3, '0')}`,
          { keyword: {} },
        ])
      ),
    });
    sessionsByColumn = {};

    await read();

    const sessionsQuery = jest
      .mocked(runEsql)
      .mock.calls.find(([, name]) => name === ATTRIBUTE_SESSIONS_SPAN_NAME)?.[2];
    expect(sessionsQuery?.toRequest().query.match(/COUNT_DISTINCT/g)).toHaveLength(
      MAX_ATTRIBUTE_CANDIDATES
    );
    expect(valueQueries).toHaveLength(0);
    expect(ATTRIBUTE_VALUES_SPAN_NAME).toBeDefined();
  });
});
