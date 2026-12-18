/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { robustGet, robustSet, robustUnset } from './robust_field_access';

describe('robust field access', () => {
  describe('get', () => {
    it('fetches a value with basic key', () => {
      expect(robustGet({ key: 'a.b.c', document: { a: { b: { c: 'my-value' } } } })).toEqual(
        'my-value'
      );
    });

    it('fetches a value with mixed notation', () => {
      expect(robustGet({ key: 'a.b.c', document: { 'a.b': { c: 'my-value' } } })).toEqual(
        'my-value'
      );
    });

    it('fetches a value with different mixed notation', () => {
      expect(robustGet({ key: 'a.b.c', document: { a: { 'b.c': 'my-value' } } })).toEqual(
        'my-value'
      );
    });

    it('fetches a value using only dot notation', () => {
      expect(robustGet({ key: 'a.b.c', document: { 'a.b.c': 'my-value' } })).toEqual('my-value');
    });

    it('returns undefined if the key does not exist', () => {
      expect(robustGet({ key: 'a.b.c', document: { a: { b: 'my-value' } } })).toEqual(undefined);
    });
    it('ignores inherited leaves and prefixes but still checks longer own prefixes', () => {
      const document: Record<string, unknown> = Object.create({
        host: { name: { value: 'inherited' } },
      });
      document['host.name'] = { value: 'event' };
      expect(robustGet({ key: 'toString', document })).toBeUndefined();
      expect(robustGet({ key: 'host.name.value', document })).toBe('event');
      expect(robustGet({ key: 'host.name.toString', document })).toBeUndefined();
      expect(robustGet({ key: '__proto__', document: {} })).toBeUndefined();
    });

    it('returns an array if the key exists', () => {
      expect(robustGet({ key: 'a.b', document: { a: { b: ['my-value'] } } })).toEqual(['my-value']);
    });

    it('finds the full dotted key when a shorter nested branch exists without the leaf', () => {
      expect(
        robustGet({
          key: 'threat.indicator.domain',
          document: { threat: { feed: { name: 'feed' } }, 'threat.indicator.domain': 'my-value' },
        })
      ).toEqual('my-value');
    });

    it('keeps trying longer dotted prefixes when a shorter nested branch lacks the leaf', () => {
      expect(
        robustGet({
          key: 'threat.indicator.domain',
          document: {
            threat: { feed: { name: 'feed' } },
            'threat.indicator': { domain: 'my-value' },
          },
        })
      ).toEqual('my-value');
    });

    it('keeps trying longer dotted prefixes when a shorter prefix holds a non-object', () => {
      expect(
        robustGet({ key: 'a.b.c', document: { a: 'scalar', 'a.b': { c: 'my-value' } } })
      ).toEqual('my-value');
    });

    it('returns undefined when no branch holds the leaf', () => {
      expect(
        robustGet({
          key: 'threat.indicator.domain',
          document: { threat: { feed: { name: 'feed' } }, 'threat.indicator': { type: 'domain' } },
        })
      ).toEqual(undefined);
    });
  });

  describe('set', () => {
    it('sets a value with a basic key', () => {
      expect(robustSet({ key: 'a.b.c', valueToSet: 'test-value', document: {} })).toEqual({
        a: { b: { c: 'test-value' } },
      });
    });

    it('sets a value inside an object at a dot notation path', () => {
      expect(
        robustSet({ key: 'a.b.c', valueToSet: 'test-value', document: { 'a.b': {} } })
      ).toEqual({
        'a.b': { c: 'test-value' },
      });
    });

    it('sets a value inside an object at a nested notation path', () => {
      expect(
        robustSet({ key: 'a.b.c', valueToSet: 'test-value', document: { a: { b: {} } } })
      ).toEqual({
        a: { b: { c: 'test-value' } },
      });
    });

    it('sets a value and overwrites the existing value with dot notation', () => {
      expect(
        robustSet({ key: 'a.b.c', valueToSet: 'test-new', document: { 'a.b.c': 'test-original' } })
      ).toEqual({
        'a.b.c': 'test-new',
      });
    });

    it('sets a value and overwrites the existing value with nested notation', () => {
      expect(
        robustSet({
          key: 'a.b.c',
          valueToSet: 'test-new',
          document: { a: { b: { c: 'test-original' } } },
        })
      ).toEqual({
        a: { b: { c: 'test-new' } },
      });
    });

    it('sets a value and overwrites the existing value with mixed notation', () => {
      expect(
        robustSet({
          key: 'a.b.c',
          valueToSet: 'test-new',
          document: { 'a.b': { c: 'test-original' } },
        })
      ).toEqual({
        'a.b': { c: 'test-new' },
      });
    });

    it('sets a value and ignores non-object values on the path', () => {
      expect(
        robustSet({
          key: 'a.b.c',
          valueToSet: 'test-new',
          document: { 'a.b': 'test-ignore' },
        })
      ).toEqual({
        'a.b': 'test-ignore',
        a: { b: { c: 'test-new' } },
      });
    });

    it('sets the value correctly if an object already exists at the path', () => {
      expect(
        robustSet({
          key: 'a.b',
          valueToSet: 'test-new',
          document: { 'a.b': {} },
        })
      ).toEqual({ 'a.b': 'test-new' });
    });
  });

  describe('unset', () => {
    it('unsets a value with a basic key', () => {
      const document = { a: { b: { c: 'test-value', d: 'x' } } };
      robustUnset({ key: 'a.b.c', document });

      expect(document).toEqual({
        a: { b: { d: 'x' } },
      });
    });

    it('unsets a value with a basic key and remove empty objects', () => {
      const document = { a: { b: { c: 'test-value' } } };
      robustUnset({ key: 'a.b.c', document });

      expect(document).toEqual({});
    });

    it('unsets a value inside an object at a dot notation path', () => {
      const document = { 'a.b': { c: 'test-value', d: 'x' } };
      robustUnset({ key: 'a.b.c', document });

      expect(document).toEqual({
        'a.b': { d: 'x' },
      });
    });

    it('unsets a value inside an object at a dot notation path and removed empty object', () => {
      const document = { 'a.b': { c: 'test-value' } };
      robustUnset({ key: 'a.b.c', document });

      expect(document).toEqual({});
    });

    it('unsets a value with dot notation key', () => {
      const document = { 'a.b.c': 'test-value' };
      robustUnset({ key: 'a.b.c', document });

      expect(document).toEqual({});
    });

    it('ignores non-object values on the path', () => {
      const document = { 'a.b': 'test-ignore' };
      robustUnset({ key: 'a.b.c', document });

      expect(document).toEqual({
        'a.b': 'test-ignore',
      });
    });

    it('unsets object value', () => {
      const document = { 'a.b': { c: 1 } };
      robustUnset({ key: 'a.b', document });

      expect(document).toEqual({});
    });
  });
});
