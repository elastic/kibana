/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildLeefProcessors, detectLeef, formatLeefHint, resolveLeefDelimiter } from './leef';

const LEEF_1_SPACES =
  '<13>1 2019-01-18T11:07:53.520Z 10.0.1.7 LEEF:1.0|Microsoft|MSExchange|2013 SP1|15345|src=10.0.1.7 dst=10.0.0.5 sev=5 srcPort=81 dstPort=21';
const LEEF_2_CARET =
  '<113>1 2019-01-18T11:07:53.520+07:00 hostname4 LEEF:2.0|Lancope|StealthWatch|1.0|41|^|src=10.0.1.8^dst=10.0.0.5^sev=5^srcPort=81^dstPort=21';
const LEEF_2_HEX = 'LEEF:2.0|Lancope|StealthWatch|1.0|41|x5E|src=10.0.1.8^dst=10.0.0.5';
const LEEF_1_TAB = 'LEEF:1.0|QRadar|QRM|1.0|NEW_PORT_DISCOVERD|src=172.5.6.67\tdst=172.50.123.1';

describe('resolveLeefDelimiter', () => {
  it.each([
    ['^', '^'],
    ['x5E', '^'],
    ['0x5E', '^'],
    ['X09', '\t'],
    ['', undefined],
    [undefined, undefined],
    ['abc', undefined],
  ])('resolves %p to %p', (raw, expected) => {
    expect(resolveLeefDelimiter(raw)).toBe(expected);
  });
});

describe('detectLeef', () => {
  it('returns undefined for non-LEEF samples', () => {
    expect(detectLeef(['{"a":1}', 'plain text line'])).toBeUndefined();
  });

  it('returns undefined when too few samples are LEEF', () => {
    expect(detectLeef([LEEF_1_TAB, 'a', 'b', 'c'])).toBeUndefined();
  });

  it('uses the 2.0 delimiter field, including hex form', () => {
    expect(detectLeef([LEEF_2_CARET, LEEF_2_HEX])).toEqual({
      versions: ['2.0'],
      delimiter: '^',
      hasEscapedHeader: false,
      matchedSamples: 2,
      totalSamples: 2,
    });
  });

  it('ignores LEEF wrapped in JSON', () => {
    expect(detectLeef(['{"message":"<13>host LEEF:1.0|V|P|1|E|src=1\\tdst=2"}'])).toBeUndefined();
  });

  it('breaks separator ties in favour of common LEEF separators', () => {
    expect(detectLeef(['LEEF:1.0|V|P|1|E|url=http://a/?x=1&y=2 src=1.1.1.1'])?.delimiter).toBe(' ');
  });

  it('prefers common LEEF separators over characters inside values', () => {
    const dn = 'CN=Jane Doe,OU=Users,OU=Corp,DC=corp,DC=local';
    expect(
      detectLeef([`LEEF:1.0|V|P|1|E|src=10.0.0.1\tusrName=${dn}\tdst=10.0.0.2`])?.delimiter
    ).toBe('\t');
    expect(
      detectLeef([`LEEF:1.0|V|P|1|E|src=10.0.0.1 usrName=${dn} dst=10.0.0.2`])?.delimiter
    ).toBe(' ');
  });

  it('flags escaped characters in header fields', () => {
    expect(detectLeef(['LEEF:1.0|Acme\\|Labs|P|1|E|src=1'])?.hasEscapedHeader).toBe(true);
  });

  it('uses tab for LEEF 1.0 tab-separated attributes', () => {
    expect(detectLeef([LEEF_1_TAB])?.delimiter).toBe('\t');
  });

  it('infers the delimiter when LEEF 1.0 uses a non-tab separator', () => {
    expect(detectLeef([LEEF_1_SPACES])?.delimiter).toBe(' ');
  });

  it('leaves the delimiter undefined when samples disagree', () => {
    const detection = detectLeef([LEEF_1_TAB, LEEF_2_CARET]);
    expect(detection?.versions).toEqual(['1.0', '2.0']);
    expect(detection?.delimiter).toBeUndefined();
  });

  it('leaves the delimiter undefined when undeclared samples use different separators', () => {
    const detection = detectLeef([
      'LEEF:1.0|V|P|1|E|src=1\tdst=2\tusr=a',
      'LEEF:1.0|V|P|1|E|src=1 dst=2 usr=a',
    ]);
    expect(detection?.delimiter).toBeUndefined();
  });

  it('falls back to tab for single-attribute samples', () => {
    expect(detectLeef(['LEEF:1.0|V|P|1|E|src=1.2.3.4'])?.delimiter).toBe('\t');
  });

  it('leaves the delimiter undefined when keys follow an unrecognized separator', () => {
    expect(detectLeef(['LEEF:1.0|V|P|1|E|src=1;dst=2;usr=a'])?.delimiter).toBeUndefined();
    expect(
      detectLeef(['LEEF:1.0|V|P|1|E|url=https://example.test/?a=1&b=2'])?.delimiter
    ).toBeUndefined();
  });

  it('reads a pipe declared as the LEEF 2.0 delimiter', () => {
    expect(detectLeef(['LEEF:2.0|V|P|1|E|||src=1|dst=2'])?.delimiter).toBe('|');
    const [grok] = buildLeefProcessors({
      versions: ['2.0'],
      delimiter: '|',
      hasEscapedHeader: false,
      matchedSamples: 1,
      totalSamples: 1,
    });
    const delimiterPattern = grok?.grok?.pattern_definitions?.LEEF_DELIMITER ?? '';
    expect(new RegExp(`^${delimiterPattern}$`).test('|')).toBe(true);
  });
});

describe('buildLeefProcessors', () => {
  it('builds a header grok and an attribute kv split on the escaped delimiter', () => {
    const processors = buildLeefProcessors({
      versions: ['2.0'],
      delimiter: '^',
      hasEscapedHeader: false,
      matchedSamples: 1,
      totalSamples: 1,
    });
    const [header, attributes] = processors;
    expect(processors).toHaveLength(2);
    expect(header?.grok?.tag).toBe('leef_parse_header');
    expect(attributes?.kv?.field_split).toBe('\\^(?=[\\w.\\-]+=)');
    expect(attributes?.kv?.target_field).toBe('_tmp.leef.attributes');
    // Payloads without any key=value pair (free text) skip kv instead of failing the document.
    expect(attributes?.kv?.if).toContain("contains('=')");
  });

  it('omits kv when the delimiter is unknown', () => {
    const processors = buildLeefProcessors({
      versions: ['1.0', '2.0'],
      hasEscapedHeader: false,
      matchedSamples: 2,
      totalSamples: 2,
    });
    expect(processors).toHaveLength(1);
    expect(processors[0]?.grok).toBeDefined();
  });

  it('unescapes header fields when samples escape them', () => {
    const processors = buildLeefProcessors({
      versions: ['1.0'],
      delimiter: '\t',
      hasEscapedHeader: true,
      matchedSamples: 1,
      totalSamples: 1,
    });
    expect(processors.flatMap((p) => (p?.gsub ? [p.gsub.field] : []))).toEqual([
      'observer.vendor',
      'observer.product',
      'observer.version',
      'event.code',
    ]);
  });
});

describe('formatLeefHint', () => {
  const detection = {
    versions: ['1.0'],
    delimiter: '\t',
    hasEscapedHeader: false,
    matchedSamples: 5,
    totalSamples: 5,
  };

  it('says no kv was seeded when the delimiter is unknown', () => {
    const { delimiter, ...unknownDelimiter } = detection;
    const hint = formatLeefHint(unknownDelimiter);
    expect(hint).toContain('no kv processor was seeded');
    expect(hint).not.toContain('leef_parse_attributes');
  });

  it('warns that unmatched samples will fail the header grok', () => {
    expect(formatLeefHint({ ...detection, matchedSamples: 4 })).toContain(
      "1 of 5 samples didn't match the LEEF header"
    );
    expect(formatLeefHint(detection)).not.toContain("didn't match");
  });
});
