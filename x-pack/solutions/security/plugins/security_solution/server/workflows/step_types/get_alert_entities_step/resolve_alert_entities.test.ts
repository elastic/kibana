/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolveAlertEntities } from './resolve_alert_entities';

const localUserAlert = (hostId: string, hostName: string, entityIds?: string[]) => ({
  _source: { host: { id: hostId, name: hostName }, user: { name: 'Administrator' } },
  fields: {
    'host.name': [hostName],
    'user.name': ['Administrator'],
    ...(entityIds ? { 'kibana.alert.entity.id': entityIds } : {}),
  },
});

describe('resolveAlertEntities', () => {
  it('computes the entity store ids of an alert without a stamp', () => {
    const [hosts, users] = resolveAlertEntities({
      entityTypes: ['host', 'user'],
      hits: [localUserAlert('h1', 'SRV1')],
    });

    expect(hosts.entities).toEqual([{ count: 1, id: 'host:h1', name: 'SRV1', type: 'host' }]);
    expect(users.entities).toEqual([
      { count: 1, id: 'user:Administrator@h1@local', name: 'Administrator@SRV1', type: 'user' },
    ]);
  });

  it('keeps the same user name on two hosts as two entities', () => {
    const [users] = resolveAlertEntities({
      entityTypes: ['user'],
      hits: [localUserAlert('h1', 'SRV1'), localUserAlert('h2', 'SRV2')],
    });

    expect(users.entities.map(({ id }) => id)).toEqual([
      'user:Administrator@h1@local',
      'user:Administrator@h2@local',
    ]);
    expect(users.total).toBe(2);
  });

  it('prefers the id the enrichment stamped, picked by type from the mixed array', () => {
    const [hosts, users] = resolveAlertEntities({
      entityTypes: ['host', 'user'],
      hits: [
        localUserAlert('h1', 'SRV1', ['service:svc', 'user:stamped-user', 'host:stamped-host']),
      ],
    });

    expect(hosts.entities.map(({ id }) => id)).toEqual(['host:stamped-host']);
    expect(users.entities.map(({ id }) => id)).toEqual(['user:stamped-user']);
  });

  it('counts the alerts of an entity and names it from the first, newest, alert', () => {
    const [hosts] = resolveAlertEntities({
      entityTypes: ['host'],
      hits: [
        localUserAlert('h1', 'NEW-NAME'),
        localUserAlert('h1', 'OLD-NAME'),
        localUserAlert('h2', 'SRV2'),
      ],
    });

    expect(hosts.entities).toEqual([
      { count: 2, id: 'host:h1', name: 'NEW-NAME', type: 'host' },
      { count: 1, id: 'host:h2', name: 'SRV2', type: 'host' },
    ]);
  });

  // `kibana.alert.rule.uuid` is not requested: the search variant skips the gate that reads it.
  it('computes the id of an Okta user alert that carries neither the alert marker nor an asset kind', () => {
    const [users] = resolveAlertEntities({
      entityTypes: ['user'],
      hits: [
        {
          _source: { event: { kind: 'signal', module: 'okta' }, user: { name: 'alice' } },
          fields: { 'user.name': ['alice'] },
        },
      ],
    });

    expect(users.entities).toEqual([
      { count: 1, id: 'user:alice@okta', name: 'alice', type: 'user' },
    ]);
  });

  it('skips an alert that has no identity for the type', () => {
    const [services] = resolveAlertEntities({
      entityTypes: ['service'],
      hits: [localUserAlert('h1', 'SRV1')],
    });

    expect(services).toEqual({ entities: [], total: 0 });
  });
});
