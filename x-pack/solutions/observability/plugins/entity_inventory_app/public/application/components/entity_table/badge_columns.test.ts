/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InventoryType } from '@kbn/entity-inventory-plugin/common';
import {
  HOST_TYPE_FIXTURE,
  K8S_DEPLOYMENT_TYPE_FIXTURE,
} from '../../../__fixtures__/inventory_data';
import { isBadgeColumn } from './badge_columns';

describe('isBadgeColumn', () => {
  it.each(['k8s.cluster.name', 'kubernetes.namespace', 'kubernetes.deployment.name'])(
    'marks %s as a badge column',
    (columnName) => {
      expect(isBadgeColumn(columnName)).toBe(true);
    }
  );

  it.each([
    'last_seen',
    'entity.id',
    'host.name',
    'cloud.account.id',
    'k8s.deployment.uid',
    'k8s.deployment.available',
  ])('does not mark the unrelated column %s', (columnName) => {
    expect(isBadgeColumn(columnName)).toBe(false);
  });

  it.each([
    'k8s.cluster.name.keyword',
    'cluster.name',
    'K8S.CLUSTER.NAME',
    'k8s.namespace.name',
    'k8s.node.name',
    'constructor',
    'toString',
  ])('does not mark the near miss %s', (columnName) => {
    expect(isBadgeColumn(columnName)).toBe(false);
  });

  // Fails when a definition renames a context column and the fixtures follow it.
  describe.each<{ fixture: InventoryType; contextColumnNames: string[] }>([
    { fixture: HOST_TYPE_FIXTURE, contextColumnNames: ['k8s.cluster.name'] },
    {
      fixture: K8S_DEPLOYMENT_TYPE_FIXTURE,
      contextColumnNames: [
        'k8s.cluster.name',
        'kubernetes.namespace',
        'kubernetes.deployment.name',
      ],
    },
  ])('the $fixture.type fixture', ({ fixture, contextColumnNames }) => {
    const columnNames = fixture.columns.map(({ name }) => name);

    it.each(contextColumnNames)('has the context column %s as a badge column', (columnName) => {
      expect(columnNames).toContain(columnName);
      expect(isBadgeColumn(columnName)).toBe(true);
    });
  });
});
