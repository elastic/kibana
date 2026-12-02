/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailAlertRef } from '@kbn/alertzero-common';
import { isGroupNode } from '../trail_shared';
import { withFocusAlert, withoutFocusAlert } from './trail_pin_focus';
import { getFocusGroupNodeIds } from './trail_focus_path';
import {
  PIN_ALERT_A,
  PIN_ALERT_B,
  forkedTrail,
  twoAlertGroupTrail,
} from './__fixtures__/trail_fixtures';

const groupAlerts = (trail: Trail): TrailAlertRef[] =>
  trail.nodes.flatMap((node) => (isGroupNode(node) ? node.details.alerts : []));

describe('withFocusAlert', () => {
  it('returns the trail itself without an alert or with one that no group lists', () => {
    const trail = forkedTrail('a1');
    expect(withFocusAlert(trail, undefined)).toBe(trail);
    expect(withFocusAlert(trail, 'unknown')).toBe(trail);
  });

  it('refocuses only for an alert a group node lists', () => {
    const trail = forkedTrail('a1');

    expect(withFocusAlert(trail, 'a1')).not.toBe(trail);
    expect(withFocusAlert(trail, 'a4')).not.toBe(trail);
    expect(withFocusAlert(trail, 'nope')).toBe(trail);
    expect(withFocusAlert(trail, undefined)).toBe(trail);
  });

  it('makes the alert the only focus alert of every group that lists it', () => {
    const trail = twoAlertGroupTrail();
    const focused = withFocusAlert(trail, PIN_ALERT_A);

    expect(focused.focusAlertId).toBe(PIN_ALERT_A);
    const alerts = groupAlerts(focused);
    expect(alerts.length).toBeGreaterThan(0);
    alerts.forEach(({ id, isFocus }) => expect(isFocus).toBe(id === PIN_ALERT_A));
  });

  it('moves the focus the server chose to the alert, so the focus group follows it', () => {
    const trail = forkedTrail('a1');
    expect(getFocusGroupNodeIds(trail)).toContain('class:false_positive');

    const focused = withFocusAlert(trail, 'a4');

    expect(getFocusGroupNodeIds(focused)).toEqual([
      'class:true_positive',
      'decision:tp',
      'investigation:inv-2',
    ]);
  });

  it('does not mutate the trail and leaves other nodes as they are', () => {
    const trail = twoAlertGroupTrail();
    const before = JSON.stringify(trail);
    const focused = withFocusAlert(trail, PIN_ALERT_A);

    expect(JSON.stringify(trail)).toBe(before);
    trail.nodes.forEach((node, index) => {
      if (!isGroupNode(node)) expect(focused.nodes[index]).toBe(node);
    });
    expect(focused.edges).toBe(trail.edges);
  });

  it('leaves the verdicts, confidences and rationales of the alerts as they are', () => {
    const trail = forkedTrail('a1');
    const focused = withFocusAlert(trail, 'a3');
    const strip = ({ isFocus, ...rest }: TrailAlertRef) => rest;

    expect(groupAlerts(focused).map(strip)).toEqual(groupAlerts(trail).map(strip));
  });
});

describe('withoutFocusAlert', () => {
  it('clears the focus alert of the trail and every isFocus of its group nodes', () => {
    const trail = twoAlertGroupTrail();
    expect(trail.focusAlertId).toBe(PIN_ALERT_B);
    expect(groupAlerts(trail).some(({ isFocus }) => isFocus)).toBe(true);

    const cleared = withoutFocusAlert(trail);

    expect(cleared.focusAlertId).toBeUndefined();
    expect(cleared).not.toHaveProperty('focusAlertId');
    const alerts = groupAlerts(cleared);
    expect(alerts.length).toBeGreaterThan(0);
    alerts.forEach(({ isFocus }) => expect(isFocus).toBe(false));
  });

  it('leaves no group for the focus logic: the initial focus group is empty', () => {
    expect(getFocusGroupNodeIds(twoAlertGroupTrail())).not.toEqual([]);
    expect(getFocusGroupNodeIds(withoutFocusAlert(twoAlertGroupTrail()))).toEqual([]);
  });

  it('clears an isFocus mark that has no focusAlertId, and a focusAlertId with no mark', () => {
    const marked = forkedTrail('a1');
    const { focusAlertId, ...markedOnly } = marked;
    expect(focusAlertId).toBe('a1');
    expect(groupAlerts(withoutFocusAlert(markedOnly)).some(({ isFocus }) => isFocus)).toBe(false);

    const idOnly = withFocusAlert(forkedTrail(), 'ghost');
    expect(withoutFocusAlert({ ...idOnly, focusAlertId: 'a1' }).focusAlertId).toBeUndefined();
  });

  it('is the trail itself when there is no focus to clear', () => {
    const trail = forkedTrail();
    expect(trail.focusAlertId).toBeUndefined();

    expect(withoutFocusAlert(trail)).toBe(trail);
    expect(withoutFocusAlert({ batchExecutionId: 'batch', nodes: [], edges: [] })).toEqual({
      batchExecutionId: 'batch',
      nodes: [],
      edges: [],
    });
  });

  it('does not mutate the trail, and keeps everything else as it is', () => {
    const trail = twoAlertGroupTrail();
    const before = JSON.stringify(trail);
    const cleared = withoutFocusAlert(trail);
    const strip = ({ isFocus, ...rest }: TrailAlertRef) => rest;

    expect(JSON.stringify(trail)).toBe(before);
    expect(groupAlerts(cleared).map(strip)).toEqual(groupAlerts(trail).map(strip));
    trail.nodes.forEach((node, index) => {
      if (!isGroupNode(node)) expect(cleared.nodes[index]).toBe(node);
    });
    expect(cleared.edges).toBe(trail.edges);
  });
});
