/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { computePrefixRange, type PrefixResult } from './typed_prefix';

describe('computePrefixRange', () => {
  const expectPrefix = (
    query: string,
    expectedPrefix: string,
    expectedClassification: PrefixResult['classification']
  ) => {
    const result = computePrefixRange(query);
    expect(result.prefix).toBe(expectedPrefix);
    expect(result.classification).toBe(expectedClassification);
    if (expectedPrefix.length > 0) {
      expect(query.substring(result.range.start, result.range.end)).toBe(expectedPrefix);
    }
  };

  describe('single-token prefix (multi-token overlap handled by attachReplacementRanges)', () => {
    it('IS N → last token N', () => {
      expectPrefix('FROM a | WHERE foo IS N', 'N', 'token-based');
    });

    it('IS NOT N → last token N', () => {
      expectPrefix('FROM a | WHERE foo IS NOT N', 'N', 'token-based');
    });

    it('NULLS F → last token F', () => {
      expectPrefix('FROM a | SORT field NULLS F', 'F', 'token-based');
    });

    it('NOT I → last token I', () => {
      expectPrefix('FROM a | WHERE foo NOT I', 'I', 'token-based');
    });

    it('NULLS followed by whitespace → empty prefix', () => {
      expectPrefix('FROM a | SORT field NULLS ', '', 'token-based');
    });

    it('NULLS followed by whitespace after ASC → empty prefix', () => {
      expectPrefix('FROM a | SORT field ASC NULLS ', '', 'token-based');
    });

    it('complete NOT IN followed by whitespace → no prefix', () => {
      expectPrefix('FROM a | WHERE foo NOT IN ', '', 'token-based');
    });
  });

  describe('dot-field combining', () => {
    it('event.data in WHERE', () => {
      expectPrefix('FROM a | WHERE event.data', 'event.data', 'compound-prefix');
    });

    it('event.data.fi in KEEP', () => {
      expectPrefix('FROM a | KEEP event.data.fi', 'event.data.fi', 'compound-prefix');
    });

    it('event.duration inside function call', () => {
      expectPrefix('FROM a | EVAL ROUND(event.duration', 'event.duration', 'compound-prefix');
    });

    it('backtick-quoted field with dot', () => {
      expectPrefix('FROM a | KEEP `my field`.na', '`my field`.na', 'compound-prefix');
    });

    it('trailing dot after dotted field keeps the dotted prefix', () => {
      expectPrefix('FROM a | KEEP event.data.', 'event.data.', 'compound-prefix');
    });
  });

  describe('token-based baselines', () => {
    it('source pattern in FROM mode', () => {
      expectPrefix('FROM logs-*', 'logs-*', 'token-based');
    });

    it('source pattern with dot in FROM mode', () => {
      expectPrefix('FROM logs-*.data', 'logs-*.data', 'token-based');
    });

    it('decimal literal is not treated as dot-field', () => {
      expectPrefix('FROM a | WHERE x > 3.14', '3.14', 'token-based');
    });

    it('spaces around dot prevent combining', () => {
      expectPrefix('FROM a | EVAL a . b', 'b', 'token-based');
    });

    it('uses the trailing token even beyond 500 visible tokens', () => {
      const repeatedClauses = Array.from({ length: 260 }, (_, i) => `| EVAL f${i} = ${i}`).join(
        ' '
      );
      const query = `FROM a ${repeatedClauses} | WHERE tail`;

      expectPrefix(query, 'tail', 'token-based');
    });
  });

  describe('structural delimiters', () => {
    it('delimiters like ( ) , = produce empty prefix', () => {
      expectPrefix('FROM a | STATS COUNT(', '', 'token-based');
      expectPrefix('FROM a | EVAL ROUND(field,', '', 'token-based');
      expectPrefix('FROM a | EVAL ROUND(field)', '', 'token-based');
      expectPrefix('FROM a | EVAL x =', '', 'token-based');
    });
  });

  describe('fallback required', () => {
    it('incomplete string after LIKE', () => {
      expectPrefix('FROM a | WHERE foo LIKE "pat', '"pat', 'fallback-required');
    });

    it('incomplete string after RLIKE', () => {
      expectPrefix('FROM a | WHERE foo RLIKE "[a-z', '"[a-z', 'fallback-required');
    });
  });
});
