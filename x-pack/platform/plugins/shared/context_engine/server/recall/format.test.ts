/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import type {
  AiIndexRecallResult,
  RecallResult,
  SessionEventRecallResult,
  SessionMemoryRecallResult,
} from '@kbn/context-engine-common';
import { formatRecallResultsAsYaml, YAML_RESULTS_HEADER } from './format';

describe('recall YAML formatting', () => {
  it('formats empty results as an empty YAML sequence with a trailing newline', () => {
    const yaml = formatRecallResultsAsYaml([]);

    expect(yaml).toBe('results: []\n');
    expect(parse(yaml)).toEqual({ results: [] });
  });

  it('formats all three result variants with deterministic key order and round-trips through YAML parse', () => {
    const aiResult: AiIndexRecallResult = {
      attributes: { service: 'checkout', retries: 3, tags: ['latency', 'pool'] },
      content: 'Checkout depends on payments.',
      date: '2026-12-01T09:42:17.000Z',
      source: 'ai_index:ops-memory',
      id: 'ki-1',
    };
    const memoryResult: SessionMemoryRecallResult = {
      attributes: { incident: 'INC-4211' },
      content: 'Roll back when p95 latency stays above 800 ms.',
      date: '2026-12-01T10:05:41.000Z',
      source: 'session_memory',
      session_id: 'session-1',
      id: 'mem-1',
    };
    const eventResult: SessionEventRecallResult = {
      content: 'Where is the deployment checklist?',
      role: 'user',
      date: '2026-12-01T09:55:00.000Z',
      source: 'session_events',
      session_id: 'session-1',
      id: 'evt-1',
    };

    const results: RecallResult[] = [aiResult, memoryResult, eventResult];
    const yaml = formatRecallResultsAsYaml(results);

    expect(yaml).toBe(
      [
        'results:',
        '  - id: ki-1',
        '    source: ai_index:ops-memory',
        '    date: "2026-12-01T09:42:17.000Z"',
        '    content: Checkout depends on payments.',
        '    attributes:',
        '      service: checkout',
        '      retries: 3',
        '      tags:',
        '        - latency',
        '        - pool',
        '  - id: mem-1',
        '    session_id: session-1',
        '    source: session_memory',
        '    date: "2026-12-01T10:05:41.000Z"',
        '    content: Roll back when p95 latency stays above 800 ms.',
        '    attributes:',
        '      incident: INC-4211',
        '  - id: evt-1',
        '    session_id: session-1',
        '    source: session_events',
        '    date: "2026-12-01T09:55:00.000Z"',
        '    role: user',
        '    content: Where is the deployment checklist?',
        '',
      ].join('\n')
    );

    const parsed = parse(yaml);
    expect(parsed).toEqual({ results });
    expect(Object.keys(parsed.results[0])).toEqual([
      'id',
      'source',
      'date',
      'content',
      'attributes',
    ]);
    expect(Object.keys(parsed.results[1])).toEqual([
      'id',
      'session_id',
      'source',
      'date',
      'content',
      'attributes',
    ]);
    expect(Object.keys(parsed.results[2])).toEqual([
      'id',
      'session_id',
      'source',
      'date',
      'role',
      'content',
    ]);
  });

  it('omits absent and explicit undefined optional fields', () => {
    const aiWithoutOptionals: AiIndexRecallResult = {
      id: 'ki-1',
      source: 'ai_index:docs',
      content: 'Minimal KI',
    };
    const aiWithUndefinedOptionals: AiIndexRecallResult = {
      id: 'ki-2',
      source: 'ai_index:docs',
      date: undefined,
      content: 'Explicit undefined optionals',
      attributes: undefined,
    };
    const memoryWithoutAttributes: SessionMemoryRecallResult = {
      id: 'mem-1',
      session_id: 's1',
      source: 'session_memory',
      date: '2026-12-01T10:00:00.000Z',
      content: 'Memory without attributes',
      attributes: undefined,
    };

    const yaml = formatRecallResultsAsYaml([
      aiWithoutOptionals,
      aiWithUndefinedOptionals,
      memoryWithoutAttributes,
    ]);

    expect(yaml).not.toContain('date: null');
    expect(yaml).not.toContain('attributes:');
    expect(parse(yaml)).toEqual({
      results: [
        { id: 'ki-1', source: 'ai_index:docs', content: 'Minimal KI' },
        { id: 'ki-2', source: 'ai_index:docs', content: 'Explicit undefined optionals' },
        {
          id: 'mem-1',
          session_id: 's1',
          source: 'session_memory',
          date: '2026-12-01T10:00:00.000Z',
          content: 'Memory without attributes',
        },
      ],
    });
  });

  it('uses block scalars for multiline Markdown and does not wrap long lines or URLs', () => {
    const longUrl = `https://docs.example.com/runbooks/checkout-service/${'very-long-segment-'.repeat(8)}troubleshooting`;
    const markdown = [
      '# Checkout Incident Runbook',
      '',
      `- Inspect pool metrics at ${longUrl}`,
      '- Verify downstream latency before scaling.',
    ].join('\n');
    const result: AiIndexRecallResult = {
      id: 'ki-md',
      source: 'ai_index:runbooks',
      content: markdown,
    };

    const yaml = formatRecallResultsAsYaml([result]);

    expect(yaml).toContain('content: |-');
    expect(yaml).toContain(longUrl);
    expect(parse(yaml)).toEqual({ results: [result] });
  });

  it('escapes YAML-significant characters and scalar-like strings safely for round-tripping', () => {
    const results: RecallResult[] = [
      {
        id: 'true',
        source: 'ai_index:ops',
        content: 'key: value # not a comment: "quoted" and \'single\'',
        attributes: {
          flag: 'false',
          empty: 'null',
          digits: '01234',
          dashed: '- leading dash',
        },
      },
      {
        id: '123',
        session_id: 'null',
        source: 'session_memory',
        date: '2026-12-01T10:00:00.000Z',
        content: '---\n- item: [a, b]\n{braces: true}',
      },
    ];

    const yaml = formatRecallResultsAsYaml(results);

    expect(parse(yaml)).toEqual({ results });
  });

  it('does not emit YAML anchors or aliases for shared object references in attributes', () => {
    const sharedTags = ['checkout', 'p1'];
    const sharedMeta = { owner: 'payments-team', tier: 1 };
    const results: RecallResult[] = [
      {
        id: 'ki-1',
        source: 'ai_index:ops',
        content: 'First result',
        attributes: { tags: sharedTags, meta: sharedMeta, mirror: sharedMeta },
      },
      {
        id: 'ki-2',
        source: 'ai_index:ops',
        content: 'Second result',
        attributes: { tags: sharedTags, meta: sharedMeta },
      },
    ];

    const yaml = formatRecallResultsAsYaml(results);

    expect(yaml).not.toMatch(/[&*]a\d+/);
    expect(parse(yaml)).toEqual({ results });
  });

  it('composes multi-result YAML identically from YAML_RESULTS_HEADER and single-result entries', () => {
    const results: RecallResult[] = [
      {
        id: 'ki-md',
        source: 'ai_index:runbooks',
        content: '# Runbook\n\n  leading spaces\n- bullet 1\n- bullet 2\n',
        attributes: { service: 'checkout', tags: ['ops', 'p1'] },
      },
      {
        id: 'mem-1',
        session_id: 'session-1',
        source: 'session_memory',
        date: '2026-12-01T10:05:41.000Z',
        content: '\n\nleading blank lines\n\n',
      },
      {
        id: 'evt-2',
        session_id: 'session-2',
        source: 'session_events',
        date: '2026-12-01T09:56:00.000Z',
        role: 'assistant',
        content: 'Check the release runbook.',
      },
    ];

    const itemFragments = results.map((result) => {
      const singleYaml = formatRecallResultsAsYaml([result]);
      expect(singleYaml.startsWith(YAML_RESULTS_HEADER)).toBe(true);
      return singleYaml.slice(YAML_RESULTS_HEADER.length);
    });

    expect(YAML_RESULTS_HEADER + itemFragments.join('')).toBe(formatRecallResultsAsYaml(results));
  });

  it('quotes YAML 1.1 ambiguous keys, values, and ISO timestamps so YAML 1.1 parsers preserve types', () => {
    const results: RecallResult[] = [
      {
        id: 'ki-compat',
        source: 'ai_index:ops',
        date: '2026-12-01T09:42:17.000Z',
        content: 'Preserve scalar types across YAML 1.1 and 1.2 parsers.',
        attributes: {
          on: 'first',
          yes: 'second',
          no: 'third',
          off: 'fourth',
          country: 'NO',
          ratio: '1:20',
          underscore: '1_000',
        },
      },
    ];

    const yaml = formatRecallResultsAsYaml(results);

    expect(parse(yaml)).toEqual({ results });
    expect(parse(yaml, { schema: 'yaml-1.1' })).toEqual({ results });
  });
});
