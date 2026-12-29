/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getProjectRoutingFromEsqlQuery,
  hasProjectRoutingInstruction,
  setProjectRoutingInEsqlQuery,
} from './set_instructions_helpers';

describe('set instructions helpers', () => {
  describe('getProjectRoutingFromEsqlQuery', () => {
    describe('when project_routing is not set', () => {
      it('should return undefined for a simple FROM query', () => {
        const queryString = 'FROM my_index';
        const result = getProjectRoutingFromEsqlQuery(queryString);
        expect(result).toBeUndefined();
      });

      it('should return undefined for a query with other SET instructions', () => {
        const queryString = 'SET other_setting = "value"; FROM my_index';
        const result = getProjectRoutingFromEsqlQuery(queryString);
        expect(result).toBeUndefined();
      });
    });

    describe('when project_routing is set', () => {
      it('should return the correct project routing for "_alias:*"', () => {
        const queryString = 'SET project_routing = "_alias:*"; FROM my_index';
        const result = getProjectRoutingFromEsqlQuery(queryString);
        expect(result).toBe('_alias:*');
      });

      it('should return the correct project routing for "_alias:_origin"', () => {
        const queryString = 'SET project_routing = "_alias:_origin"; FROM my_index';
        const result = getProjectRoutingFromEsqlQuery(queryString);
        expect(result).toBe('_alias:_origin');
      });

      it('should work with multiple SET instructions', () => {
        const queryString =
          'SET other_setting = "value"; SET project_routing = "_alias: projectId"; FROM my_index';
        const result = getProjectRoutingFromEsqlQuery(queryString);
        expect(result).toBe('_alias: projectId');
      });
    });
  });

  describe('hasProjectRoutingInstruction', () => {
    it('is true for a routing in any letter case, including one that cannot be read', () => {
      expect(hasProjectRoutingInstruction('SET project_routing = "_alias:*"; FROM logs-*')).toBe(
        true
      );
      expect(hasProjectRoutingInstruction('SET Project_Routing = "_alias:*"; FROM logs-*')).toBe(
        true
      );
      expect(getProjectRoutingFromEsqlQuery('SET Project_Routing = "_alias:*"; FROM logs-*')).toBe(
        undefined
      );
    });

    it('is false without a routing, other settings included', () => {
      expect(hasProjectRoutingInstruction('FROM logs-* | LIMIT 10')).toBe(false);
      expect(hasProjectRoutingInstruction('SET time_zone = "UTC"; FROM logs-*')).toBe(false);
    });
  });

  describe('setProjectRoutingInEsqlQuery', () => {
    it('adds the routing to a query without one', () => {
      expect(setProjectRoutingInEsqlQuery('FROM logs-* | LIMIT 10', '_alias:*')).toBe(
        'SET project_routing = "_alias:*";\nFROM logs-* | LIMIT 10'
      );
    });

    it('replaces a different or misspelled routing, keeping other settings', () => {
      expect(
        setProjectRoutingInEsqlQuery(
          'SET a = 1; SET Project_Routing = "_alias:other"; FROM logs-*',
          '_alias:*'
        )
      ).toBe('SET project_routing = "_alias:*";\nSET a = 1; FROM logs-*');
    });

    it('removes the routing when no value is given', () => {
      expect(
        setProjectRoutingInEsqlQuery(
          'SET project_routing = "_alias:*";\nFROM logs-* | LIMIT 10',
          undefined
        )
      ).toBe('FROM logs-* | LIMIT 10');
    });

    it('returns the query unchanged when it already has exactly this routing', () => {
      const query = 'SET time_zone = "UTC";\nSET project_routing = "_alias:*"; FROM logs-*';
      expect(setProjectRoutingInEsqlQuery(query, '_alias:*')).toBe(query);
      expect(setProjectRoutingInEsqlQuery('  FROM logs-*', undefined)).toBe('  FROM logs-*');
    });

    it('escapes quotes in the value', () => {
      expect(setProjectRoutingInEsqlQuery('FROM logs-*', 'a"b')).toBe(
        'SET project_routing = "a\\"b";\nFROM logs-*'
      );
    });
  });
});
