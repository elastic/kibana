/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiDocument } from '../../common/http_api/knowledge_indicators';
import { toKiReferenceViews } from './ki_reference_views';

describe('toKiReferenceViews', () => {
  it('returns no references when they are missing or empty', () => {
    expect(toKiReferenceViews(undefined, {})).toEqual([]);
    expect(toKiReferenceViews([], {})).toEqual([]);
  });

  it('skips references without a string uri', () => {
    const references = [
      null,
      { relation: 'derived_from' },
      { uri: '', relation: 'derived_from' },
      { uri: ['ki://a'], relation: 'relates_to' },
      { uri: 'ki://b', relation: 'relates_to' },
    ] as unknown as KiDocument['references'];

    expect(toKiReferenceViews(references, {})).toEqual([
      { uri: 'ki://b', relation: 'relates_to', kind: 'ki', id: 'b' },
    ]);
  });

  it('ignores a description that is not a string', () => {
    const references = [
      { uri: 'index://logs-*', relation: 'relates_to', description: ['Logs'] },
      { uri: 'ki://b', relation: 'relates_to', description: 42 },
    ] as unknown as KiDocument['references'];

    expect(toKiReferenceViews(references, {})).toEqual([
      { uri: 'index://logs-*', relation: 'relates_to', kind: 'other' },
      { uri: 'ki://b', relation: 'relates_to', kind: 'ki', id: 'b' },
    ]);
  });

  it('keeps the stored order and puts a missing or unknown relation under other', () => {
    expect(
      toKiReferenceViews(
        [
          { uri: 'ki://a', relation: 'unknown' },
          { uri: 'index://logs-*' },
          { uri: 'ki://b', relation: 'supersedes' },
        ],
        {}
      )
    ).toEqual([
      { uri: 'ki://a', relation: 'other', kind: 'ki', id: 'a' },
      { uri: 'index://logs-*', relation: 'other', kind: 'other' },
      { uri: 'ki://b', relation: 'supersedes', kind: 'ki', id: 'b' },
    ]);
  });

  it('labels KIs with the current title of their target, then the stored label', () => {
    expect(
      toKiReferenceViews(
        [
          { uri: 'ki://renamed', relation: 'relates_to', description: 'Old name' },
          { uri: 'ki://untitled', relation: 'relates_to', description: 'Stored name' },
          { uri: 'ki://legacy', relation: 'relates_to', description: 'to' },
          { uri: 'ki://fact', relation: 'derived_from', description: 'to' },
          { uri: 'ki://blank', relation: 'relates_to', description: '  ' },
        ],
        {
          'ki://renamed': { index: 'backing-2', status: 'active', title: 'New name' },
          'ki://untitled': { index: 'backing-1', status: 'active' },
          'ki://legacy': { index: 'backing-1', status: 'active' },
          'ki://fact': { index: 'backing-1', status: 'active' },
          'ki://blank': { index: 'backing-1', status: 'active', title: ' ' },
        }
      )
    ).toEqual([
      {
        uri: 'ki://renamed',
        relation: 'relates_to',
        kind: 'ki',
        id: 'renamed',
        label: 'New name',
        target: { index: 'backing-2', status: 'active' },
      },
      {
        uri: 'ki://untitled',
        relation: 'relates_to',
        kind: 'ki',
        id: 'untitled',
        label: 'Stored name',
        target: { index: 'backing-1', status: 'active' },
      },
      {
        uri: 'ki://legacy',
        relation: 'relates_to',
        kind: 'ki',
        id: 'legacy',
        target: { index: 'backing-1', status: 'active' },
      },
      {
        uri: 'ki://fact',
        relation: 'derived_from',
        kind: 'ki',
        id: 'fact',
        label: 'to',
        target: { index: 'backing-1', status: 'active' },
      },
      {
        uri: 'ki://blank',
        relation: 'relates_to',
        kind: 'ki',
        id: 'blank',
        target: { index: 'backing-1', status: 'active' },
      },
    ]);
  });

  it('keeps deleted targets, and leaves the target out when the KI is not found', () => {
    expect(
      toKiReferenceViews(
        [
          { uri: 'ki://gone', relation: 'supersedes', description: 'Gone' },
          { uri: 'ki://missing', relation: 'supersedes', description: 'Missing' },
        ],
        { 'ki://gone': { index: 'backing-1', status: 'deleted', title: 'Gone' } }
      )
    ).toEqual([
      {
        uri: 'ki://gone',
        relation: 'supersedes',
        kind: 'ki',
        id: 'gone',
        label: 'Gone',
        target: { index: 'backing-1', status: 'deleted' },
      },
      { uri: 'ki://missing', relation: 'supersedes', kind: 'ki', id: 'missing', label: 'Missing' },
    ]);
  });

  it('marks conversations, dated session turns and other references', () => {
    expect(
      toKiReferenceViews(
        [
          { uri: 'conversation://c1', relation: 'derived_from', description: 'Trip planning' },
          {
            uri: 'session://c1/t1',
            relation: 'derived_from',
            description: '2026-11-02T18:40:12.000Z',
          },
          { uri: 'session://c1/t2', relation: 'derived_from', description: 'Turn 3' },
          { uri: 'session-memory://m1', relation: 'derived_from', description: 'Bob likes aisles' },
          { uri: 'trace://t1', relation: 'derived_from' },
        ],
        {}
      )
    ).toEqual([
      {
        uri: 'conversation://c1',
        relation: 'derived_from',
        kind: 'conversation',
        id: 'c1',
        label: 'Trip planning',
      },
      {
        uri: 'session://c1/t1',
        relation: 'derived_from',
        kind: 'session_turn',
        date: '2026-11-02T18:40:12.000Z',
      },
      { uri: 'session://c1/t2', relation: 'derived_from', kind: 'other' },
      {
        uri: 'session-memory://m1',
        relation: 'derived_from',
        kind: 'other',
        label: 'Bob likes aisles',
      },
      { uri: 'trace://t1', relation: 'derived_from', kind: 'other' },
    ]);
  });
});
