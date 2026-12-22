/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toProcessResultFields } from './process_result_fields';

describe('toProcessResultFields', () => {
  it('should return only supported process fields', () => {
    expect(
      toProcessResultFields({
        pid: 42,
        entity_id: 'e-42',
        command: '/bin/x',
        code: 'ok',
        descendants: [],
        process_name: 'x',
      })
    ).toEqual({ pid: 42, entity_id: 'e-42', command: '/bin/x' });
  });

  it.each([undefined, null, false, 42, 'text', {}, []])(
    'should ignore absent or non-object content %p',
    (content) => {
      expect(toProcessResultFields(content)).toEqual({});
    }
  );

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '42'])(
    'should omit invalid pid %p',
    (pid) => {
      expect(toProcessResultFields({ pid })).toEqual({});
    }
  );

  it('should accept pid and entity id boundaries', () => {
    expect(
      toProcessResultFields({ pid: Number.MAX_SAFE_INTEGER, entity_id: 'e'.repeat(256) })
    ).toEqual({ pid: Number.MAX_SAFE_INTEGER, entity_id: 'e'.repeat(256) });
    expect(toProcessResultFields({ pid: 1 })).toEqual({ pid: 1 });
  });

  it.each(['', 'e'.repeat(257), 42, null])('should omit invalid entity id %p', (entity_id) => {
    expect(toProcessResultFields({ entity_id })).toEqual({});
  });

  it.each(['', 42, null])('should omit invalid command %p', (command) => {
    expect(toProcessResultFields({ command })).toEqual({});
  });

  it('should truncate commands without truncating entity ids', () => {
    expect(
      toProcessResultFields({ pid: 0, entity_id: 'e'.repeat(300), command: 'x'.repeat(2000) })
    ).toEqual({ command: 'x'.repeat(1024) });
  });
});
