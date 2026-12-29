/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  OBSERVABLE_TYPE_AGENT_ID,
  OBSERVABLE_TYPE_IPV4,
} from '../../../common/constants/observables';
import { DEFAULT_OBSERVABLE_TYPES } from '../../../common/observables/default_observable_types';
import {
  toObservableTypeRows,
  toObservableTypes,
  toObservableTypeSettings,
  withObservableTypeFormValue,
} from './observable_type_rows';

const customType = { key: 'employee-id', label: 'Employee ID' };

describe('observable_type_rows', () => {
  describe('toObservableTypeRows', () => {
    it('returns the built-in types with their default fields when nothing is stored', () => {
      const rows = toObservableTypeRows({ observableTypes: [], observableTypeSettings: [] });

      expect(rows.map(({ key }) => key)).toEqual(Object.keys(DEFAULT_OBSERVABLE_TYPES));
      expect(rows.every(({ isBuiltin }) => isBuiltin)).toBe(true);
      expect(rows.find(({ key }) => key === OBSERVABLE_TYPE_AGENT_ID.key)?.paths).toEqual([
        { path: 'agent.id', enabled: true },
      ]);
    });

    it('applies a stored toggle to a built-in field', () => {
      const rows = toObservableTypeRows({
        observableTypes: [],
        observableTypeSettings: [
          { key: OBSERVABLE_TYPE_AGENT_ID.key, paths: [{ path: 'agent.id', enabled: false }] },
        ],
      });

      expect(rows.find(({ key }) => key === OBSERVABLE_TYPE_AGENT_ID.key)?.paths).toEqual([
        { path: 'agent.id', enabled: false },
      ]);
    });

    it('adds a custom type after the built-in types with its fields and pattern', () => {
      const rows = toObservableTypeRows({
        observableTypes: [customType],
        observableTypeSettings: [
          {
            key: 'employee-id',
            valuePattern: '^E\\d{6}$',
            paths: [{ path: 'user.employee_id', enabled: true }],
          },
        ],
      });

      expect(rows[rows.length - 1]).toEqual({
        key: 'employee-id',
        label: 'Employee ID',
        isBuiltin: false,
        paths: [{ path: 'user.employee_id', enabled: true }],
        valuePattern: '^E\\d{6}$',
      });
    });

    it('does not return the default value pattern of a built-in type', () => {
      const rows = toObservableTypeRows({ observableTypes: [], observableTypeSettings: [] });

      expect(rows.find(({ key }) => key === OBSERVABLE_TYPE_IPV4.key)).not.toHaveProperty(
        'valuePattern'
      );
    });

    it('keeps the stored order of the custom types, also for keys that look like integers', () => {
      const rows = toObservableTypeRows({
        observableTypes: [
          { key: 'abc', label: 'Abc' },
          { key: '7', label: 'Seven' },
        ],
        observableTypeSettings: [],
      });

      expect(rows.map(({ key }) => key)).toEqual([
        ...Object.keys(DEFAULT_OBSERVABLE_TYPES),
        'abc',
        '7',
      ]);
    });

    it('ignores the settings of a type that does not exist', () => {
      const rows = toObservableTypeRows({
        observableTypes: [],
        observableTypeSettings: [{ key: 'deleted-type', paths: [{ path: 'a', enabled: true }] }],
      });

      expect(rows.find(({ key }) => key === 'deleted-type')).toBeUndefined();
    });
  });

  describe('toObservableTypes', () => {
    it('returns only the custom types, with a key and a label', () => {
      const rows = toObservableTypeRows({
        observableTypes: [customType],
        observableTypeSettings: [],
      });

      expect(toObservableTypes(rows)).toEqual([customType]);
    });
  });

  describe('toObservableTypeSettings', () => {
    it('returns no entry when every row has its defaults', () => {
      const rows = toObservableTypeRows({
        observableTypes: [customType],
        observableTypeSettings: [],
      });

      expect(toObservableTypeSettings(rows)).toEqual([]);
    });

    it('stores only the fields of a built-in type that differ from the defaults', () => {
      const rows = toObservableTypeRows({ observableTypes: [], observableTypeSettings: [] });
      const ipv4 = rows.find(({ key }) => key === OBSERVABLE_TYPE_IPV4.key);
      ipv4?.paths.splice(
        0,
        2,
        { path: 'source.ip', enabled: true },
        { path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] }
      );
      ipv4?.paths.push({ path: 'client.ip', enabled: true });

      expect(toObservableTypeSettings(rows)).toEqual([
        {
          key: OBSERVABLE_TYPE_IPV4.key,
          paths: [
            { path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] },
            { path: 'client.ip', enabled: true },
          ],
        },
      ]);
    });

    it('stores the fields and the pattern of a custom type', () => {
      const settings = [
        {
          key: 'employee-id',
          valuePattern: '^E\\d{6}$',
          paths: [{ path: 'user.employee_id', enabled: false }],
        },
      ];
      const rows = toObservableTypeRows({
        observableTypes: [customType],
        observableTypeSettings: settings,
      });

      expect(toObservableTypeSettings(rows)).toEqual(settings);
    });

    it('stores the pattern of a new custom type that has no fields', () => {
      const rows = withObservableTypeFormValue(
        toObservableTypeRows({ observableTypes: [], observableTypeSettings: [] }),
        { key: 'badge', label: 'Badge', valuePattern: '^B\\d+$' }
      );

      expect(toObservableTypeSettings(rows)).toEqual([{ key: 'badge', valuePattern: '^B\\d+$' }]);
    });

    it('stores a pattern with its spaces as typed', () => {
      const rows = withObservableTypeFormValue(
        toObservableTypeRows({ observableTypes: [], observableTypeSettings: [] }),
        { key: 'badge', label: 'Badge', valuePattern: ' ^B$ ' }
      );

      expect(toObservableTypeSettings(rows)).toEqual([{ key: 'badge', valuePattern: ' ^B$ ' }]);
    });

    it('returns the stored settings after a round trip', () => {
      const settings = [
        { key: OBSERVABLE_TYPE_AGENT_ID.key, paths: [{ path: 'agent.id', enabled: false }] },
        { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
      ];
      const rows = toObservableTypeRows({
        observableTypes: [customType],
        observableTypeSettings: settings,
      });

      expect(toObservableTypeSettings(rows)).toEqual(settings);
    });

    it('drops an empty list of excluded values', () => {
      const rows = toObservableTypeRows({
        observableTypes: [],
        observableTypeSettings: [
          {
            key: OBSERVABLE_TYPE_AGENT_ID.key,
            paths: [{ path: 'agent.id', enabled: true, excludedValues: [] }],
          },
        ],
      });

      expect(toObservableTypeSettings(rows)).toEqual([]);
    });
  });
});

describe('withObservableTypeFormValue', () => {
  const rows = toObservableTypeRows({
    observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
    observableTypeSettings: [
      { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
    ],
  });

  it('adds a new custom type with no fields', () => {
    const result = withObservableTypeFormValue(rows, {
      key: 'badge',
      label: 'Badge',
      valuePattern: '^B\\d+$',
    });

    expect(result[result.length - 1]).toEqual({
      key: 'badge',
      label: 'Badge',
      isBuiltin: false,
      paths: [],
      valuePattern: '^B\\d+$',
    });
  });

  it('keeps the fields of an edited custom type and sets the pattern', () => {
    const result = withObservableTypeFormValue(rows, {
      key: 'employee-id',
      label: 'Employee number',
      valuePattern: '^E\\d{6}$',
    });

    expect(result.find(({ key }) => key === 'employee-id')).toEqual({
      key: 'employee-id',
      label: 'Employee number',
      isBuiltin: false,
      paths: [{ path: 'user.employee_id', enabled: true }],
      valuePattern: '^E\\d{6}$',
    });
    expect(result).toHaveLength(rows.length);
  });

  it('removes the pattern when the value is empty', () => {
    const withPattern = withObservableTypeFormValue(rows, {
      key: 'employee-id',
      label: 'Employee ID',
      valuePattern: '^E$',
    });
    const result = withObservableTypeFormValue(withPattern, {
      key: 'employee-id',
      label: 'Employee ID',
      valuePattern: '  ',
    });

    expect(result.find(({ key }) => key === 'employee-id')).not.toHaveProperty('valuePattern');
  });

  it('replaces the stored fields with the fields of the flyout', () => {
    const result = withObservableTypeFormValue(rows, {
      key: 'employee-id',
      label: 'Employee ID',
      paths: [{ path: 'user.badge', enabled: false }],
    });

    expect(result.find(({ key }) => key === 'employee-id')?.paths).toEqual([
      { path: 'user.badge', enabled: false },
    ]);
  });

  it('adds a new custom type with the fields of the flyout', () => {
    const result = withObservableTypeFormValue(rows, {
      key: 'badge',
      label: 'Badge',
      paths: [{ path: 'user.badge', enabled: true }],
    });

    expect(result[result.length - 1].paths).toEqual([{ path: 'user.badge', enabled: true }]);
  });
});
