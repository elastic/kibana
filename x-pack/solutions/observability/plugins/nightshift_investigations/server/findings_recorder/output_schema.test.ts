/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_HYPOTHESES,
  MAX_IMPACT_TOOL_ENTITIES,
} from '@kbn/agentic-investigations-plugin/common';
import { fromJSONSchema } from '@kbn/zod/v4/from_json_schema';
import {
  FINDINGS_JSON_SCHEMA,
  LIVE_FINDINGS_JSON_SCHEMA,
  findingsOutputSchema,
  entityIdFor,
  limitEvidence,
  limitFindings,
} from './output_schema';

describe('findings output', () => {
  it('sets no hard size limits in the schema the model is held to', () => {
    expect(JSON.stringify(FINDINGS_JSON_SCHEMA)).not.toMatch(/maxLength|maxItems/);
  });

  it('accepts long text and trims it to the store limits', () => {
    const long = 'x'.repeat(20_000);
    const parsed = findingsOutputSchema.safeParse({
      summary: long,
      verdict: long,
      impact_summary: long,
      impact_entities: Array.from({ length: 20 }, (_, i) => ({ name: `svc-${i}` })),
      hypotheses: Array.from({ length: MAX_HYPOTHESES + 10 }, () => ({
        candidate: long,
        confidence: 1.4,
        status: 'investigating' as const,
        reason: long,
      })),
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const limited = limitFindings(parsed.data);
    expect(limited.summary.length).toBeLessThan(long.length);
    expect(limited.verdict?.length).toBeLessThan(long.length);
    expect(limited.impact_summary?.length).toBeLessThan(long.length);
    expect(limited.impact_entities).toHaveLength(MAX_IMPACT_TOOL_ENTITIES);
    expect(limited.hypotheses).toHaveLength(MAX_HYPOTHESES);
    expect(limited.hypotheses[0].confidence).toBe(1);
    expect(limited.hypotheses[0].candidate.length).toBeLessThan(long.length);
  });

  it('keeps each confidence within what its status means', () => {
    const parsed = findingsOutputSchema.safeParse({
      summary: 's',
      hypotheses: [
        { candidate: 'a', confidence: 0.6, status: 'confirmed' },
        { candidate: 'b', confidence: 0.35, status: 'dismissed' },
        { candidate: 'c', confidence: 0.95, status: 'investigating' },
        { candidate: 'd', confidence: 0.9, status: 'confirmed' },
      ],
    });
    if (!parsed.success) throw new Error('expected a valid record');

    expect(limitFindings(parsed.data).hypotheses.map(({ confidence }) => confidence)).toEqual([
      0.8, 0.2, 0.95, 0.9,
    ]);
  });

  it('still rejects a record without a summary or with an unknown status', () => {
    expect(findingsOutputSchema.safeParse({ hypotheses: [] }).success).toBe(false);
    expect(
      findingsOutputSchema.safeParse({
        summary: 's',
        hypotheses: [{ candidate: 'c', confidence: 0.5, status: 'maybe' }],
      }).success
    ).toBe(false);
  });
});

describe('evidence', () => {
  const chart = (points: Array<{ x: string; y: number }>) => ({
    type: 'line' as const,
    title: 'Errors per minute, 01:00 to 01:30 UTC',
    x_axis: { type: 'time' as const },
    y_axis: { unit: 'number' as const },
    series: [{ name: 'errors', points }],
    annotations: [{ x: '2026-08-09T01:12:00Z', label: 'deploy' }],
  });
  const points = [
    { x: '2026-08-09T01:10:00Z', y: 3 },
    { x: '2026-08-09T01:11:00Z', y: 412 },
    { x: '2026-08-09T01:12:00Z', y: 398 },
  ];

  it('keeps a chart that fits and its description', () => {
    expect(limitEvidence({ description: 'Errors jumped.', chart: chart(points) })).toEqual({
      description: 'Errors jumped.',
      chart: chart(points),
    });
  });

  it('drops points that are not finite numbers or have no x, and a chart left with none', () => {
    const kept = limitEvidence({
      chart: chart([...points, { x: '', y: 5 }, { x: '2026-08-09T01:13:00Z', y: Number.NaN }]),
    });
    expect(kept?.chart?.series[0].points).toHaveLength(3);
    expect(limitEvidence({ description: 'Only text.', chart: chart([]) })).toEqual({
      description: 'Only text.',
    });
    expect(limitEvidence({ chart: chart([]) })).toBeUndefined();
  });

  it('trims a chart to the store limits', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ x: `2026-08-09T01:${i}`, y: i }));
    const kept = limitEvidence({
      chart: {
        ...chart(many),
        series: Array.from({ length: 9 }, () => ({ name: 'a', points: many })),
      },
    });
    expect(kept?.chart?.series).toHaveLength(5);
    expect(kept?.chart?.series[0].points).toHaveLength(100);
  });

  it('thins an oversized series across the whole window, keeping the first and last point', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ x: `2026-08-09T01:${i}`, y: i }));
    const [{ points: kept }] = limitEvidence({ chart: chart(many) })?.chart?.series ?? [];
    expect(kept).toHaveLength(100);
    expect(kept[0]).toEqual(many[0]);
    expect(kept[99]).toEqual(many[299]);
  });

  it('keeps every point of a series that fits', () => {
    const exact = Array.from({ length: 100 }, (_, i) => ({ x: `2026-08-09T01:${i}`, y: i }));
    expect(limitEvidence({ chart: chart(exact) })?.chart?.series[0].points).toEqual(exact);
  });

  it('lets a record retract the impact evidence with null, and keeps omission distinct', () => {
    const base = { summary: 's', impact_summary: 'x', hypotheses: [] };
    const retract = findingsOutputSchema.safeParse({ ...base, impact_evidence: null });
    expect(retract.success).toBe(true);
    if (!retract.success) return;
    expect(limitFindings(retract.data).impact_evidence).toBeNull();
    const omit = findingsOutputSchema.safeParse(base);
    if (!omit.success) throw new Error('expected a valid record');
    expect(limitFindings(omit.data).impact_evidence).toBeUndefined();
  });

  it('carries evidence through the record, keeping at most two items per hypothesis', () => {
    const parsed = findingsOutputSchema.safeParse({
      summary: 's',
      impact_summary: 'Checkout failed.',
      impact_evidence: { chart: chart(points) },
      hypotheses: [
        {
          candidate: 'Bad deploy',
          confidence: 0.8,
          status: 'confirmed',
          evidence: [
            { chart: chart(points), caveat: 'The last bucket is partial.' },
            { chart: chart(points) },
            { chart: chart(points), caveat: 'c' },
          ],
        },
      ],
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const record = limitFindings(parsed.data);
    expect(record.impact_evidence?.chart?.series[0].points).toHaveLength(3);
    expect(record.hypotheses[0].evidence).toHaveLength(2);
    expect(record.hypotheses[0].evidence?.[0].description).toBe('The last bucket is partial.');
    expect(record.hypotheses[0].evidence?.[1].description).toBeUndefined();
  });

  it('keeps only charts as hypothesis evidence, never a description the model adds', () => {
    const parsed = findingsOutputSchema.safeParse({
      summary: 's',
      hypotheses: [
        {
          candidate: 'Bad deploy',
          confidence: 0.8,
          status: 'confirmed',
          evidence: [
            { caveat: 'No chart to qualify.' },
            { chart: chart(points), description: 'Errors rose after the deploy.' },
          ],
        },
      ],
    });
    if (!parsed.success) throw new Error('expected a valid record');
    expect(limitFindings(parsed.data).hypotheses[0].evidence).toEqual([
      { chart: expect.objectContaining({ title: expect.any(String) }) },
    ]);
  });

  it('carries the checks and blind spots of a hypothesis, trimmed to the store', () => {
    const check = (expected: string, outcome = 'supports') => ({ expected, found: 'f', outcome });
    const parsed = findingsOutputSchema.safeParse({
      summary: 's',
      hypotheses: [
        {
          candidate: 'Bad deploy',
          confidence: 0.5,
          status: 'investigating',
          checks: [
            {
              expected: ' Errors start with the deploy ',
              found: 'r'.repeat(12_000),
              outcome: 'supports',
            },
            check('  '),
            check('Errors stop after the rollback', 'not_tested'),
            check('Three'),
            check('Four'),
            check('Five'),
            check('Six'),
          ],
          unknowns: [' Deploy logs were not available. ', '', 'Two.', 'Three.', 'Four.'],
        },
        {
          candidate: 'Network',
          confidence: 0.1,
          status: 'dismissed',
          checks: [],
          unknowns: ['  '],
        },
      ],
    });
    if (!parsed.success) throw new Error(parsed.error.message);
    const [open, dismissed] = limitFindings(parsed.data).hypotheses;
    expect(open.checks?.map(({ expected }) => expected)).toEqual([
      'Errors start with the deploy',
      'Errors stop after the rollback',
      'Three',
      'Four',
      'Five',
    ]);
    expect(open.checks?.[0].found).toHaveLength(10_000);
    expect(open.checks?.[1].outcome).toBe('not_tested');
    expect(open.unknowns).toEqual(['Deploy logs were not available.', 'Two.', 'Three.']);
    expect(dismissed).not.toHaveProperty('checks');
    expect(dismissed).not.toHaveProperty('unknowns');
  });

  it('rejects a check outcome it does not know', () => {
    const parsed = findingsOutputSchema.safeParse({
      summary: 's',
      hypotheses: [
        {
          candidate: 'Bad deploy',
          confidence: 0.5,
          status: 'investigating',
          checks: [{ expected: 'e', found: 'f', outcome: 'maybe' }],
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('proposals', () => {
  const parse = (proposals: unknown) => {
    const parsed = findingsOutputSchema.safeParse({ summary: 's', hypotheses: [], proposals });
    if (!parsed.success) throw new Error(parsed.error.message);
    return limitFindings(parsed.data).proposals;
  };

  it('keeps at most three, trims the title and the comment to the store limits', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ title: ` t${i} `, comment: `c${i}` }));
    expect(parse(many)).toHaveLength(3);
    const [long] = parse([{ title: 'x'.repeat(400), comment: 'y'.repeat(9_000) }]) ?? [];
    expect(long.title).toHaveLength(256);
    expect(long.comment).toHaveLength(8_192);
    expect(parse([{ title: ' trimmed ', comment: 'c' }])?.[0].title).toBe('trimmed');
  });

  it('keeps an impact and a confidence the store knows, and leaves out one it does not', () => {
    const [known, unknown] =
      parse([
        { supersedes: ' P1 ', title: 'a', comment: 'c', impact: 'low', confidence: 'high' },
        {
          supersedes: '   ',
          title: 'b',
          comment: 'c',
          impact: 'catastrophic',
          confidence: 'certain',
        },
      ]) ?? [];
    expect(known).toMatchObject({ supersedes: 'P1', impact: 'low', confidence: 'high' });
    expect(unknown).not.toHaveProperty('supersedes');
    expect(unknown).not.toHaveProperty('impact');
    expect(unknown).not.toHaveProperty('confidence');
  });

  it('reads a null optional field as absent instead of rejecting the record', () => {
    const [proposal] =
      parse([
        {
          supersedes: null,
          title: 'a',
          comment: 'c',
          impact: null,
          confidence: null,
          action_workflow_id: null,
          action_input: null,
        },
      ]) ?? [];
    expect(proposal).toEqual({ title: 'a', comment: 'c' });
  });

  it('accepts the same null optional fields in the schema the inference client validates against', () => {
    const toolSchema = fromJSONSchema(FINDINGS_JSON_SCHEMA as unknown as Record<string, unknown>);
    const result = toolSchema?.safeParse({
      summary: 's',
      verdict: 'v',
      severity: 'low',
      hypotheses: [],
      proposals: [
        {
          supersedes: null,
          title: 'a',
          comment: 'c',
          impact: null,
          confidence: null,
          action_workflow_id: null,
          action_input: null,
        },
      ],
    });
    expect(result?.success).toBe(true);
  });

  it('leaves the field out of the record when the model sent none', () => {
    expect(parse(undefined)).toBeUndefined();
  });

  it('keeps an action workflow with its input, and drops a blank one', () => {
    expect(
      parse([
        {
          title: 'Open an issue',
          comment: 'c',
          action_workflow_id: ' wf-open-issue ',
          action_input: { repo: 'checkout' },
        },
        { title: 'Restart', comment: 'c', action_workflow_id: '  ', action_input: { a: 1 } },
        { title: 'No input', comment: 'c', action_workflow_id: 'wf-x' },
      ])
    ).toEqual([
      {
        title: 'Open an issue',
        comment: 'c',
        action_workflow_id: 'wf-open-issue',
        action_input: { repo: 'checkout' },
      },
      { title: 'Restart', comment: 'c' },
      { title: 'No input', comment: 'c', action_workflow_id: 'wf-x', action_input: {} },
    ]);
  });

  it('asks for proposals in the final schema only', () => {
    expect(FINDINGS_JSON_SCHEMA.properties).toHaveProperty('proposals');
    expect(LIVE_FINDINGS_JSON_SCHEMA.properties).not.toHaveProperty('proposals');
  });
});

describe('entity evidence', () => {
  it('trims the evidence of each entity to what the stores accept', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ x: `2026-08-09T01:${i}`, y: i }));
    const parsed = findingsOutputSchema.safeParse({
      summary: 's',
      impact_summary: 'x',
      impact_entities: [
        {
          name: 'checkout',
          evidence: {
            description: 'Errors rose.',
            chart: {
              type: 'line',
              title: 'Errors per minute',
              x_axis: { type: 'time' },
              y_axis: { unit: 'number' },
              series: [{ name: 'errors', points: many }],
            },
          },
        },
        {
          name: 'payments',
          evidence: {
            chart: { type: 'line', title: 't', x_axis: { type: 'time' }, y_axis: {}, series: [] },
          },
        },
      ],
      hypotheses: [],
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const [checkout, payments] = limitFindings(parsed.data).impact_entities ?? [];
    expect(checkout.evidence?.chart?.series[0].points).toHaveLength(100);
    expect(payments.evidence).toBeUndefined();
  });
});

describe('entityIdFor', () => {
  it('uses the name when it fits the id limit', () => {
    expect(entityIdFor('checkout')).toBe('checkout');
    expect(entityIdFor('a'.repeat(256))).toBe('a'.repeat(256));
  });

  it('bounds a longer name, stably, and keeps names with the same start apart', () => {
    const first = `${'a'.repeat(300)}-one`;
    const second = `${'a'.repeat(300)}-two`;
    expect(entityIdFor(first).length).toBeLessThanOrEqual(256);
    expect(entityIdFor(first)).toBe(entityIdFor(first));
    expect(entityIdFor(first)).not.toBe(entityIdFor(second));
  });
});
