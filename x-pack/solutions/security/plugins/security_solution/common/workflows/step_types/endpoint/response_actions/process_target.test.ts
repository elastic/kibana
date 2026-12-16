/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { KillProcessRouteRequestSchema } from '../../../../api/endpoint/actions/response_actions/kill_process/kill_process';
import {
  PROCESS_ENTITY_ID_MAX_LENGTH,
  PROCESS_TARGET_EXACTLY_ONE_MESSAGE,
  buildProcessTargetInputShape,
  buildProcessResultFieldsShape,
  refineExactlyOneProcessTarget,
  toProcessTargetParameters,
} from './process_target';

const schema = z.object(buildProcessTargetInputShape()).superRefine(refineExactlyOneProcessTarget);

describe('process target', () => {
  it('keeps the entity_id limit equal to the kill-process route limit', () => {
    const body = (length: number) => ({
      endpoint_ids: ['a'],
      parameters: { entity_id: 'e'.repeat(length) },
    });
    expect(() =>
      KillProcessRouteRequestSchema.body.validate(body(PROCESS_ENTITY_ID_MAX_LENGTH))
    ).not.toThrow();
    expect(() =>
      KillProcessRouteRequestSchema.body.validate(body(PROCESS_ENTITY_ID_MAX_LENGTH + 1))
    ).toThrow();
  });

  it('describes the exactly-one rule within the Agent Builder limit', () => {
    Object.values(buildProcessTargetInputShape()).forEach(({ description }) => {
      expect(description).toContain('exactly one of pid or entity_id');
      expect(description?.length).toBeLessThanOrEqual(120);
    });
  });

  it.each([{}, { pid: 12, entity_id: 'abc' }])('rejects zero or two targets: %j', (input) => {
    expect(schema.safeParse(input).error?.issues).toEqual([
      expect.objectContaining({ path: ['pid'], message: PROCESS_TARGET_EXACTLY_ONE_MESSAGE }),
    ]);
  });

  it.each([{ pid: 12 }, { pid: '1234' }, { entity_id: 'abc' }])(
    'accepts one target: %j',
    (input) => {
      expect(schema.parse(input)).toEqual(input);
    }
  );

  it.each([
    '0',
    '-1',
    '1.5',
    ' 12',
    '12a',
    '',
    '01',
    '1'.repeat(17),
    '9999999999999999',
    String(Number.MAX_SAFE_INTEGER + 2),
    0,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
  ])('rejects invalid pid %j', (pid) => {
    expect(schema.safeParse({ pid }).success).toBe(false);
  });

  it.each(['', ' ', '\t', 'a'.repeat(257)])('rejects invalid entity_id %j', (entity_id) => {
    expect(schema.safeParse({ entity_id }).success).toBe(false);
  });

  it('accepts the largest safe integer as a string and as a number', () => {
    expect(schema.safeParse({ pid: String(Number.MAX_SAFE_INTEGER) }).success).toBe(true);
  });

  it('accepts boundary values', () => {
    expect(schema.safeParse({ pid: Number.MAX_SAFE_INTEGER }).success).toBe(true);
    expect(schema.safeParse({ entity_id: 'a'.repeat(256) }).success).toBe(true);
  });

  it('counts defined values rather than truthy values', () => {
    const targets = z
      .object({ pid: z.number().optional(), entity_id: z.string().optional() })
      .superRefine(refineExactlyOneProcessTarget);
    expect(targets.safeParse({ pid: 0 }).success).toBe(true);
    expect(targets.safeParse({ entity_id: '' }).success).toBe(true);
    expect(targets.safeParse({ pid: 0, entity_id: '' }).success).toBe(false);
  });

  it('maps validated targets to route parameters', () => {
    expect(toProcessTargetParameters({ pid: '1234' })).toEqual({ pid: 1234 });
    expect(toProcessTargetParameters({ pid: 12 })).toEqual({ pid: 12 });
    expect(toProcessTargetParameters({ entity_id: 'abc' })).toEqual({ entity_id: 'abc' });
  });

  it('bounds optional per-host process fields', () => {
    const result = z.object(buildProcessResultFieldsShape());
    expect(result.parse({})).toEqual({});
    const fields = { pid: 42, entity_id: 'e'.repeat(256), command: 'c'.repeat(1024) };
    expect(result.parse(fields)).toEqual(fields);
    for (const invalid of [
      { pid: 0 },
      { pid: 1.5 },
      { pid: Number.MAX_SAFE_INTEGER + 1 },
      { entity_id: '' },
      { entity_id: 'e'.repeat(257) },
      { command: '' },
      { command: 'c'.repeat(1025) },
    ]) {
      expect(result.safeParse(invalid).success).toBe(false);
    }
  });
});
