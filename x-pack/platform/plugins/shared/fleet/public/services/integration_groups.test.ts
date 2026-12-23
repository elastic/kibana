/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { groupIntegrations, INTEGRATION_GROUPS } from './integration_groups';

interface Item {
  id: string;
  name: string;
  group?: string;
}

const item = (name: string, group?: string, id = name): Item => ({ id, name, group });

describe('groupIntegrations', () => {
  it('returns everything ungrouped when nothing has a group', () => {
    const items = [item('apache'), item('mysql')];

    expect(groupIntegrations(items)).toEqual({ groups: [], ungrouped: items });
  });

  it('groups packages sharing an allowlisted group', () => {
    const nginx = item('nginx', 'nginx');
    const nginxOtel = item('nginx_input_otel', 'nginx');
    const system = item('system');

    expect(groupIntegrations([nginxOtel, system, nginx])).toEqual({
      groups: [
        {
          id: 'nginx',
          group: INTEGRATION_GROUPS.nginx,
          items: [nginxOtel, nginx],
          packages: [nginxOtel, nginx],
          namedPackage: nginx,
        },
      ],
      ungrouped: [system],
    });
  });

  it('leaves packages with a group that is not allowlisted ungrouped', () => {
    const items = [item('foo', 'not_a_group'), item('foo_otel', 'not_a_group')];

    expect(groupIntegrations(items)).toEqual({ groups: [], ungrouped: items });
  });

  it('does not group a single package, even with several items for its policy templates', () => {
    const items = [item('redis', 'redis', 'redis-1'), item('redis', 'redis', 'redis-2')];

    expect(groupIntegrations(items)).toEqual({ groups: [], ungrouped: items });
  });

  it('keeps every item of a member package but lists the package once', () => {
    const nginxAccess = item('nginx', 'nginx', 'nginx-access');
    const nginxError = item('nginx', 'nginx', 'nginx-error');
    const nginxOtel = item('nginx_input_otel', 'nginx');

    const [group] = groupIntegrations([nginxAccess, nginxError, nginxOtel]).groups;

    expect(group.items).toEqual([nginxAccess, nginxError, nginxOtel]);
    expect(group.packages).toEqual([nginxAccess, nginxOtel]);
    expect(group.namedPackage).toBe(nginxAccess);
  });

  it('has no named package when no member is named after the group', () => {
    const [group] = groupIntegrations([
      item('mysql_input_otel', 'mysql'),
      item('mysql_otel', 'mysql'),
    ]).groups;

    expect(group.namedPackage).toBeUndefined();
  });

  it('returns one group per allowlisted group', () => {
    const { groups } = groupIntegrations([
      item('nginx', 'nginx'),
      item('nginx_input_otel', 'nginx'),
      item('redis', 'redis'),
      item('redis_input_otel', 'redis'),
    ]);

    expect(groups.map(({ id }) => id)).toEqual(['nginx', 'redis']);
  });
});
