/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EDITED_AT_ATTRIBUTE,
  EDITED_BY_ATTRIBUTE,
  LAST_SEEN_AT_ATTRIBUTE,
  RELATIONSHIP_KEY_ATTRIBUTE,
} from '../../../../../../common/dreaming';
import type {
  KiDocument,
  KiReferenceView,
} from '../../../../../../common/http_api/knowledge_indicators';
import {
  documentAttributesToRows,
  formatKiJsonValueAsString,
  groupKiReferences,
  readKiGovernance,
} from './view_ki_document_helpers';

describe('readKiGovernance', () => {
  it('accepts string provenance writers', () => {
    expect(
      readKiGovernance({
        governance: { provenance: { created_by: 'workflow://legacy-wf' } },
      }).createdBy
    ).toEqual({ uri: 'workflow://legacy-wf', metadata: {} });
  });

  it('returns a typed lifecycle status when present', () => {
    expect(
      readKiGovernance({
        governance: { lifecycle: { status: 'deleted' } },
      }).lifecycleStatus
    ).toBe('deleted');
    expect(
      readKiGovernance({
        governance: { lifecycle: { status: 'pending' } },
      }).lifecycleStatus
    ).toBeUndefined();
  });
});

describe('formatKiJsonValueAsString', () => {
  it('stringifies primitives and arrays', () => {
    expect(formatKiJsonValueAsString('hello')).toBe('hello');
    expect(formatKiJsonValueAsString(42)).toBe('42');
    expect(formatKiJsonValueAsString(true)).toBe('true');
    expect(formatKiJsonValueAsString(['a', 1, false])).toBe('a, 1, false');
  });

  it('returns empty string for objects', () => {
    expect(formatKiJsonValueAsString({ nested: 'x' })).toBe('');
  });
});

describe('documentAttributesToRows', () => {
  it('maps attribute entries to display rows', () => {
    expect(
      documentAttributesToRows({
        attributes: {
          region: 'us-east',
          count: 3,
          enabled: true,
          tags: ['a', 'b'],
        },
      })
    ).toEqual([
      { key: 'region', label: 'region', value: 'us-east', isDate: false },
      { key: 'count', label: 'count', value: '3', isDate: false },
      { key: 'enabled', label: 'enabled', value: 'true', isDate: false },
      { key: 'tags', label: 'tags', value: 'a, b', isDate: false },
    ]);
  });

  it('uses readable labels and marks date attributes', () => {
    expect(
      documentAttributesToRows({
        attributes: {
          [LAST_SEEN_AT_ATTRIBUTE]: '2026-01-15T12:00:00.000Z',
          'memory.number_of_occurrences': 5,
        },
      })
    ).toEqual([
      {
        key: LAST_SEEN_AT_ATTRIBUTE,
        label: 'Last seen',
        value: '2026-01-15T12:00:00.000Z',
        isDate: true,
      },
      {
        key: 'memory.number_of_occurrences',
        label: 'Occurrences',
        value: '5',
        isDate: false,
      },
    ]);
  });

  it('does not use inherited object properties as labels', () => {
    expect(documentAttributesToRows({ attributes: { toString: 'x', constructor: 'y' } })).toEqual([
      { key: 'toString', label: 'toString', value: 'x', isDate: false },
      { key: 'constructor', label: 'constructor', value: 'y', isDate: false },
    ]);
  });

  it('omits hidden attributes', () => {
    expect(
      documentAttributesToRows({
        attributes: {
          [RELATIONSHIP_KEY_ATTRIBUTE]: 'a|b|c',
          region: 'us-east',
        },
      })
    ).toEqual([{ key: 'region', label: 'region', value: 'us-east', isDate: false }]);
  });

  it('omits memory edit provenance attributes', () => {
    expect(
      documentAttributesToRows({
        attributes: {
          [EDITED_BY_ATTRIBUTE]: 'workflow://edit-wf',
          [EDITED_AT_ATTRIBUTE]: '2026-03-01T10:00:00.000Z',
          region: 'us-east',
        },
      })
    ).toEqual([{ key: 'region', label: 'region', value: 'us-east', isDate: false }]);
  });

  it('returns an empty array when attributes are missing or not an object', () => {
    expect(documentAttributesToRows({})).toEqual([]);
    expect(
      documentAttributesToRows({
        attributes: [] as unknown as KiDocument['attributes'],
      })
    ).toEqual([]);
  });
});

describe('groupKiReferences', () => {
  it('returns no groups when references are missing or empty', () => {
    expect(groupKiReferences(undefined)).toEqual([]);
    expect(groupKiReferences([])).toEqual([]);
  });

  it('groups references by relation in a fixed order, other last', () => {
    const old: KiReferenceView = { uri: 'ki://old', relation: 'supersedes', kind: 'ki', id: 'old' };
    const index: KiReferenceView = { uri: 'index://logs-*', relation: 'other', kind: 'other' };
    const trace: KiReferenceView = { uri: 'trace://t1', relation: 'derived_from', kind: 'other' };
    const related: KiReferenceView = { uri: 'ki://a', relation: 'relates_to', kind: 'ki', id: 'a' };
    const memory: KiReferenceView = {
      uri: 'ki://m1',
      relation: 'derived_from',
      kind: 'ki',
      id: 'm1',
    };

    expect(groupKiReferences([old, index, trace, related, memory])).toEqual([
      { relation: 'derived_from', items: [trace, memory] },
      { relation: 'relates_to', items: [related] },
      { relation: 'supersedes', items: [old] },
      { relation: 'other', items: [index] },
    ]);
  });
});
