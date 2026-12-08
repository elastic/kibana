/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  countAttention,
  sortAttention,
  splitAttention,
  type AttentionRow,
} from './needs_attention_rows';

const alert = (key: string, severity: string): AttentionRow => ({ key, kind: 'alert', severity });
const finding = (key: string, severity: string): AttentionRow => ({
  key,
  kind: 'finding',
  severity,
});
const keys = (rows: readonly AttentionRow[]) => rows.map(({ key }) => key);

describe('sortAttention', () => {
  it('puts the highest severity first and a policy finding before an alert of the same severity', () => {
    expect(
      keys(
        sortAttention([
          alert('a-medium', 'medium'),
          finding('f-medium', 'medium'),
          alert('a-critical', 'critical'),
          alert('a-high', 'high'),
        ])
      )
    ).toEqual(['a-critical', 'a-high', 'f-medium', 'a-medium']);
  });

  it('keeps the order it was given among equals', () => {
    expect(keys(sortAttention([alert('first', 'low'), alert('second', 'low')]))).toEqual([
      'first',
      'second',
    ]);
  });
});

describe('splitAttention', () => {
  const avery = [
    alert('critical', 'critical'),
    alert('high', 'high'),
    alert('prompt', 'medium'),
    alert('permission', 'medium'),
    alert('bypass', 'medium'),
    finding('policy', 'medium'),
  ];

  it("shows three rows with Avery Quinn's policy finding among them, and the rest behind the control", () => {
    const { shown, more } = splitAttention(avery);
    expect(keys(shown)).toEqual(['critical', 'high', 'policy']);
    expect(keys(more)).toEqual(['prompt', 'permission', 'bypass']);
  });

  it('gives the third place to the highest policy finding that is not among the first three', () => {
    const { shown, more } = splitAttention([
      alert('a', 'critical'),
      alert('b', 'high'),
      alert('c', 'high'),
      alert('d', 'medium'),
      finding('low-policy', 'low'),
      finding('lower-policy', 'low'),
    ]);
    expect(keys(shown)).toEqual(['a', 'b', 'low-policy']);
    expect(keys(more)).toEqual(['c', 'd', 'lower-policy']);
  });

  it('holds the other way round: an alert is never behind the control while only findings show', () => {
    const { shown, more } = splitAttention([
      finding('f1', 'critical'),
      finding('f2', 'high'),
      finding('f3', 'high'),
      alert('quiet', 'low'),
    ]);
    expect(keys(shown)).toEqual(['f1', 'f2', 'quiet']);
    expect(keys(more)).toEqual(['f3']);
  });

  it('shows everything where there are three rows or fewer', () => {
    const { shown, more } = splitAttention([alert('a', 'low'), finding('f', 'critical')]);
    expect(keys(shown)).toEqual(['f', 'a']);
    expect(more).toEqual([]);
  });
});

it('counts each kind', () => {
  expect(countAttention([alert('a', 'low'), finding('f', 'low'), alert('b', 'low')])).toEqual({
    alerts: 2,
    findings: 1,
  });
});
