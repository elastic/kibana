/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildAlertEntityRows } from './alert_entity_rows';

const KEEP = '`@timestamp`, _ea_entity_id';

describe('buildAlertEntityRows', () => {
  it('matches each stamped id, which also keeps alerts stamped with several ids', () => {
    const rows = buildAlertEntityRows({
      keepColumns: KEEP,
      filter: { entityIds: ['host:h1', 'user:a'] },
    }).join('\n');
    expect(rows).toContain(
      '| WHERE MV_CONTAINS(`kibana.alert.entity.id`, "host:h1") OR MV_CONTAINS(`kibana.alert.entity.id`, "user:a")'
    );
    expect(rows).not.toContain('`kibana.alert.entity.id` IN');
  });

  it('reads only stamped alerts without a FORK when there is no other source', () => {
    const rows = buildAlertEntityRows({ keepColumns: KEEP }).join('\n');
    expect(rows).toContain('| WHERE `kibana.alert.entity.id` IS NOT NULL');
    expect(rows).not.toContain('| FORK');
    expect(rows).not.toContain('user_euid');
  });

  it('casts the stamped id to KEYWORD when the alerts index is missing', () => {
    expect(buildAlertEntityRows({ keepColumns: KEEP }).join('\n')).toContain(
      '| EVAL _ea_entity_id = `kibana.alert.entity.id`::KEYWORD'
    );
  });

  it('adds the guard to the alert branch and appends the extra branches', () => {
    const rows = buildAlertEntityRows({
      keepColumns: KEEP,
      guard: 'NOT is_entity',
      extraBranches: [['WHERE is_entity', '| KEEP _ea_entity_id']],
    }).join('\n');
    expect(rows).toContain('| FORK (');
    expect(rows).toContain('WHERE (NOT is_entity) AND `kibana.alert.entity.id` IS NOT NULL');
    expect(rows).toContain('WHERE is_entity');
  });

  it('ends with one single-value row per entity, leaving the rename and aggregation to callers', () => {
    const rows = buildAlertEntityRows({ keepColumns: KEEP });
    expect(rows.slice(-2)).toEqual([
      '| MV_EXPAND _ea_entity_id',
      '| WHERE _ea_entity_id IS NOT NULL',
    ]);
  });
});
