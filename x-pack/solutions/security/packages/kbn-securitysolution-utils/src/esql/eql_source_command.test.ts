/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getIndexListFromEqlSourceQuery,
  isEqlSequenceSourceQuery,
  isEqlSourceQuery,
  parseEqlSourceQuery,
  setEqlSourceQuerySize,
} from './eql_source_command';

const SEQUENCE = 'sequence by host.name [process where true] [network where true]';

describe('EQL source command helpers', () => {
  describe('isEqlSourceQuery', () => {
    it.each([
      ['EQL logs-* "any where true"', true],
      ['  eql logs-* "any where true"', true],
      ['FROM logs-* METADATA _id', false],
      ['FROM logs-* | WHERE message == "EQL logs"', false],
      [undefined, false],
    ])('%s -> %s', (query, expected) => {
      expect(isEqlSourceQuery(query)).toBe(expected);
    });
  });

  describe('parseEqlSourceQuery', () => {
    it('reads the indices, the EQL query, the options and the rest of the query', () => {
      const parsed = parseEqlSourceQuery(
        `EQL logs-*, "my-index" "process where process.name == \\"cmd.exe\\"" METADATA _id, _index WITH {"size": 5, "timestamp_field": "event.ingested"} | KEEP host.name`
      );

      expect(parsed?.indices).toEqual(['logs-*', 'my-index']);
      expect(parsed?.eqlQuery).toBe('process where process.name == "cmd.exe"');
      expect(parsed?.options).toEqual({ size: 5, timestamp_field: 'event.ingested' });
      expect(parsed?.rest.trim()).toBe('| KEEP host.name');
    });

    it('reads an EQL query in triple quotes', () => {
      const parsed = parseEqlSourceQuery(
        'EQL logs-* """process where process.name == "cmd.exe" and true""" METADATA _id'
      );

      expect(parsed?.eqlQuery).toBe('process where process.name == "cmd.exe" and true');
    });

    it('returns undefined for a query that does not start with the EQL command', () => {
      expect(parseEqlSourceQuery('FROM logs-*')).toBeUndefined();
    });

    it('returns undefined when the head of the query cannot be read', () => {
      expect(parseEqlSourceQuery('EQL logs-* any where true')).toBeUndefined();
    });
  });

  describe('getIndexListFromEqlSourceQuery', () => {
    it('returns the indices of the command', () => {
      expect(getIndexListFromEqlSourceQuery(`EQL auditbeat-*, packetbeat-* "${SEQUENCE}"`)).toEqual(
        ['auditbeat-*', 'packetbeat-*']
      );
    });

    it('returns an empty list for a query that cannot be read', () => {
      expect(getIndexListFromEqlSourceQuery('EQL')).toEqual([]);
    });
  });

  describe('setEqlSourceQuerySize', () => {
    it('adds a WITH clause with the size', () => {
      expect(setEqlSourceQuerySize(`EQL logs-* "${SEQUENCE}" METADATA _id`, 101)).toBe(
        `EQL logs-* "${SEQUENCE}" METADATA _id WITH {"size":101}`
      );
    });

    it('adds the size to the options of the query and keeps the rest of the query', () => {
      const query = setEqlSourceQuerySize(
        `EQL logs-* "${SEQUENCE}" METADATA _id WITH {"timestamp_field": "event.ingested"} | KEEP host.name`,
        101
      );

      expect(parseEqlSourceQuery(query)?.options).toEqual({
        timestamp_field: 'event.ingested',
        size: 101,
      });
      expect(query.endsWith('| KEEP host.name')).toBe(true);
    });

    it('keeps the size the query sets', () => {
      const query = `EQL logs-* "${SEQUENCE}" METADATA _id WITH {"size": 5}`;

      expect(parseEqlSourceQuery(setEqlSourceQuerySize(query, 101))?.options).toEqual({ size: 5 });
    });

    it('returns a query that cannot be read unchanged', () => {
      expect(setEqlSourceQuerySize('EQL logs-* any where true', 101)).toBe(
        'EQL logs-* any where true'
      );
    });
  });

  describe('isEqlSequenceSourceQuery', () => {
    it.each([
      [`EQL logs-* "${SEQUENCE}" METADATA _id`, true],
      ['EQL logs-* "sample by host.name [process where true] [network where true]"', true],
      [
        `EQL logs-* "/* why */ // note\n  SEQUENCE by host.name [any where true] [any where true]"`,
        true,
      ],
      ['EQL logs-* "process where process.name == \\"sequence\\""', false],
      ['EQL logs-* "any where true"', false],
      ['FROM logs-* | WHERE message == "sequence by host.name"', false],
      [undefined, false],
    ])('%s -> %s', (query, expected) => {
      expect(isEqlSequenceSourceQuery(query)).toBe(expected);
    });
  });
});
