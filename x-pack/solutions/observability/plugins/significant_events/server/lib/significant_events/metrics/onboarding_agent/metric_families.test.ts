/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { groupFamilies, matchesFamily } from './metric_families';

describe('groupFamilies', () => {
  it('groups flat underscore names by their leading tokens instead of one family each', () => {
    const names = [
      ...Array.from({ length: 20 }, (_, index) => `exp.db_stat_table_${index}.counter`),
      ...Array.from({ length: 15 }, (_, index) => `exp.DB_SETTINGS_${index}.value`),
      ...Array.from({ length: 5 }, (_, index) => `exp.runtime_mem_${index}.value`),
      'exp.up',
    ];
    const families = groupFamilies(names, 10);
    expect([...families.keys()].sort()).toEqual([
      'exp.db_settings_*',
      'exp.db_stat_table_*',
      'exp.runtime_*',
      'exp.up',
    ]);
    expect(families.get('exp.db_settings_*')).toHaveLength(15);
  });

  it('keeps dotted families as before when they are small', () => {
    const families = groupFamilies(['system.cpu.user', 'system.cpu.idle', 'system.memory.used']);
    expect([...families.keys()]).toEqual(['system.*']);
  });
});

describe('matchesFamily', () => {
  it('matches labels, prefixes and plain dotted families case-insensitively', () => {
    expect(matchesFamily('exp.DB_STAT_a', 'exp.db_stat_*')).toBe(true);
    expect(matchesFamily('exp.db_stats', 'exp.db_stat_*')).toBe(false);
    expect(matchesFamily('system.cpu.user', 'system.cpu')).toBe(true);
    expect(matchesFamily('system.cpus', 'system.cpu')).toBe(false);
  });
});
