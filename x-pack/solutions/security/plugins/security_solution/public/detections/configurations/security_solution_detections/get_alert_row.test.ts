/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Alert } from '@kbn/alerting-types';
import { getAlertRow } from './get_alert_row';

const createAlert = (): Alert =>
  ({
    _id: 'alert-1',
    _index: '.alerts-security.alerts-default',
    'host.name': ['host-1'],
    'kibana.alert.risk_score': [21],
    'threat.enrichments': [
      { 'matched.atomic': ['a'], 'matched.field': ['source.ip'] },
      { 'matched.atomic': ['b'], 'matched.field': ['source.ip'] },
    ],
  }) as unknown as Alert;

describe('getAlertRow', () => {
  it('adds the values of a nested field leaf column to the cell data', () => {
    const { data } = getAlertRow(createAlert(), 'threat.enrichments.matched.atomic');

    expect(data).toContainEqual({ field: 'threat.enrichments.matched.atomic', value: ['a', 'b'] });
  });

  it('returns only the alert fields for a column the alert has', () => {
    const { data } = getAlertRow(createAlert(), 'host.name');

    expect(data.map(({ field }) => field)).toEqual([
      '_id',
      '_index',
      'host.name',
      'kibana.alert.risk_score',
      'threat.enrichments',
    ]);
    expect(data).toContainEqual({ field: 'host.name', value: ['host-1'] });
    expect(data).toContainEqual({ field: '_id', value: ['alert-1'] });
  });

  it('returns only the alert fields for a column with no value', () => {
    const { data } = getAlertRow(createAlert(), 'user.name');

    expect(data.find(({ field }) => field === 'user.name')).toBeUndefined();
    expect(data).toHaveLength(5);
  });

  it('converts object values to JSON strings', () => {
    const { data } = getAlertRow(createAlert(), 'host.name');

    expect(data).toContainEqual({
      field: 'threat.enrichments',
      value: [
        JSON.stringify({ 'matched.atomic': ['a'], 'matched.field': ['source.ip'] }),
        JSON.stringify({ 'matched.atomic': ['b'], 'matched.field': ['source.ip'] }),
      ],
    });
  });

  it('expands the dotted alert fields into the ecs object', () => {
    const { ecs } = getAlertRow(createAlert(), 'host.name');

    expect(ecs).toEqual({
      _id: 'alert-1',
      _index: '.alerts-security.alerts-default',
      host: { name: ['host-1'] },
      kibana: { alert: { risk_score: [21] } },
      threat: {
        enrichments: [
          { 'matched.atomic': ['a'], 'matched.field': ['source.ip'] },
          { 'matched.atomic': ['b'], 'matched.field': ['source.ip'] },
        ],
      },
    });
  });

  it('gives every cell of a row the same data and ecs references', () => {
    const alert = createAlert();
    const hostCell = getAlertRow(alert, 'host.name');
    const riskScoreCell = getAlertRow(alert, 'kibana.alert.risk_score');
    const nestedCell = getAlertRow(alert, 'threat.enrichments.matched.atomic');

    expect(riskScoreCell.data).toBe(hostCell.data);
    expect(nestedCell.ecs).toBe(hostCell.ecs);
    expect(getAlertRow(alert, 'threat.enrichments.matched.atomic').data).toBe(nestedCell.data);
  });
});
