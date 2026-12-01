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
import type { KiDocument } from '../../../../../../common/http_api/knowledge_indicators';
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

  it('groups references by relation in a fixed order', () => {
    expect(
      groupKiReferences([
        { uri: 'ki://old', relation: 'supersedes' },
        { uri: 'ki://a', relation: 'relates_to', description: 'from' },
        { uri: 'trace://t1', relation: 'derived_from' },
        { uri: 'ki://m1', relation: 'derived_from' },
        { uri: 'conversation://c1', relation: 'derived_from' },
        { uri: 'ki://b', relation: 'relates_to', description: 'to' },
      ])
    ).toEqual([
      {
        relation: 'derived_from',
        items: [
          { kind: 'other', uri: 'trace://t1' },
          { kind: 'ki', id: 'm1', uri: 'ki://m1', linkable: true },
          { kind: 'conversation', id: 'c1', uri: 'conversation://c1' },
        ],
      },
      {
        relation: 'relates_to',
        items: [
          { kind: 'ki', id: 'a', uri: 'ki://a', linkable: true },
          { kind: 'ki', id: 'b', uri: 'ki://b', linkable: true },
        ],
      },
      {
        relation: 'supersedes',
        items: [{ kind: 'ki', id: 'old', uri: 'ki://old', linkable: true }],
      },
    ]);
  });

  it('skips references without a uri', () => {
    expect(groupKiReferences([{ relation: 'derived_from' }, { relation: 'relates_to' }])).toEqual(
      []
    );
  });

  it('puts references without a known relation in a trailing other group', () => {
    expect(
      groupKiReferences([
        { uri: 'ki://a', relation: 'unknown' },
        { uri: 'index://logs-*' },
        { uri: 'ki://b', relation: 'relates_to' },
      ])
    ).toEqual([
      { relation: 'relates_to', items: [{ kind: 'ki', id: 'b', uri: 'ki://b', linkable: true }] },
      {
        relation: 'other',
        items: [
          { kind: 'ki', id: 'a', uri: 'ki://a', linkable: true },
          { kind: 'other', uri: 'index://logs-*' },
        ],
      },
    ]);
  });

  it('skips references whose uri is not a string', () => {
    const references = [
      { uri: ['ki://a', 'ki://b'] },
      { uri: ['ki://c'], relation: 'relates_to' },
      { uri: 'ki://d', relation: 'relates_to' },
    ] as unknown as KiDocument['references'];

    expect(groupKiReferences(references)).toEqual([
      { relation: 'relates_to', items: [{ kind: 'ki', id: 'd', uri: 'ki://d', linkable: true }] },
    ]);
  });

  it('ignores null reference entries', () => {
    expect(groupKiReferences([null, { uri: 'ki://a', relation: 'relates_to' }])).toEqual([
      { relation: 'relates_to', items: [{ kind: 'ki', id: 'a', uri: 'ki://a', linkable: true }] },
    ]);
  });

  it('labels KIs with the current title of their target, then the stored label', () => {
    expect(
      groupKiReferences(
        [
          { uri: 'ki://renamed', relation: 'relates_to', description: 'Old name' },
          { uri: 'ki://untitled', relation: 'relates_to', description: 'Stored name' },
          { uri: 'ki://legacy', relation: 'relates_to', description: 'to' },
          { uri: 'ki://fact', relation: 'derived_from', description: 'to' },
        ],
        {
          'ki://renamed': { index: 'backing-2', title: 'New name' },
          'ki://untitled': { index: 'backing-1' },
          'ki://legacy': { index: 'backing-1' },
          'ki://fact': { index: 'backing-1' },
        }
      )
    ).toEqual([
      {
        relation: 'derived_from',
        items: [
          {
            kind: 'ki',
            id: 'fact',
            uri: 'ki://fact',
            description: 'to',
            linkable: true,
            index: 'backing-1',
          },
        ],
      },
      {
        relation: 'relates_to',
        items: [
          {
            kind: 'ki',
            id: 'renamed',
            uri: 'ki://renamed',
            description: 'New name',
            linkable: true,
            index: 'backing-2',
          },
          {
            kind: 'ki',
            id: 'untitled',
            uri: 'ki://untitled',
            description: 'Stored name',
            linkable: true,
            index: 'backing-1',
          },
          { kind: 'ki', id: 'legacy', uri: 'ki://legacy', linkable: true, index: 'backing-1' },
        ],
      },
    ]);
  });

  it('ignores a blank title or label', () => {
    expect(
      groupKiReferences([{ uri: 'ki://a', relation: 'relates_to', description: '  ' }], {
        'ki://a': { index: 'backing-1', title: ' ' },
      })
    ).toEqual([
      {
        relation: 'relates_to',
        items: [{ kind: 'ki', id: 'a', uri: 'ki://a', linkable: true, index: 'backing-1' }],
      },
    ]);
  });

  it('does not link KIs whose target is deleted or not found', () => {
    expect(
      groupKiReferences(
        [
          { uri: 'ki://gone', relation: 'supersedes', description: 'Gone' },
          { uri: 'ki://missing', relation: 'supersedes', description: 'Missing' },
        ],
        {
          'ki://gone': { index: 'backing-1', title: 'Gone', status: 'deleted' },
        }
      )
    ).toEqual([
      {
        relation: 'supersedes',
        items: [
          {
            kind: 'ki',
            id: 'gone',
            uri: 'ki://gone',
            description: 'Gone',
            linkable: false,
            index: 'backing-1',
          },
          {
            kind: 'ki',
            id: 'missing',
            uri: 'ki://missing',
            description: 'Missing',
            linkable: false,
          },
        ],
      },
    ]);
  });
});
