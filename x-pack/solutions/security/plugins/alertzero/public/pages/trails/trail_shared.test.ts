/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailVerdict } from '@kbn/alertzero-common';
import {
  EXECUTION_STATUS_COLORS,
  VERDICT_COLORS,
  createPulseKeyframes,
  getExecutionStatusLabel,
  getVerdictBadgeColor,
  isGroupNode,
} from './trail_shared';
import { getExecutionStatusKind } from './trail_status';
import { EM_DASH, LIST_NOT_AVAILABLE } from './translations';
import {
  alertRef,
  alertsNode,
  classificationNode,
  decisionNode,
  outcomeNode,
} from './graph/__fixtures__/trail_fixtures';

describe('isGroupNode', () => {
  it('is true for the classification and decision nodes only', () => {
    expect(isGroupNode(classificationNode([alertRef('a1')]))).toBe(true);
    expect(isGroupNode(decisionNode('k', [alertRef('a1')]))).toBe(true);
    expect(isGroupNode(alertsNode())).toBe(false);
    expect(isGroupNode(outcomeNode('k', 'no_action'))).toBe(false);
  });
});

describe('verdict colors', () => {
  it('colors every verdict once, for the badges and the node cards', () => {
    expect(VERDICT_COLORS).toEqual({
      true_positive: 'danger',
      false_positive: 'success',
      inconclusive: 'warning',
      no_verdict: 'subdued',
    });
  });

  it.each<[TrailVerdict, string]>([
    ['true_positive', 'danger'],
    ['false_positive', 'success'],
    ['inconclusive', 'warning'],
    ['no_verdict', 'hollow'],
  ])('the %s badge is %s', (verdict, color) => {
    expect(getVerdictBadgeColor(verdict)).toBe(color);
  });

  it('gives a verdict it does not know the hollow badge', () => {
    expect(getVerdictBadgeColor('brand_new_verdict')).toBe('hollow');
  });
});

describe('execution status display', () => {
  it.each([
    ['completed', 'Completed', 'success'],
    ['running', 'In progress', 'primary'],
    ['waiting_for_input', 'In progress', 'primary'],
    ['timed_out', 'Failed', 'danger'],
  ])('%s reads %s with the %s dot', (status, label, color) => {
    expect(getExecutionStatusLabel(status)).toBe(label);
    expect(EXECUTION_STATUS_COLORS[getExecutionStatusKind(status)]).toBe(color);
  });

  it('shows a status it does not know as it is, with the subdued dot', () => {
    expect(getExecutionStatusLabel('something_new')).toBe('something_new');
    expect(EXECUTION_STATUS_COLORS[getExecutionStatusKind('something_new')]).toBe('subdued');
  });
});

describe('the em dash', () => {
  it('is the one the list shows for a missing value', () => {
    expect(EM_DASH).toBe('—');
    expect(LIST_NOT_AVAILABLE).toBe(EM_DASH);
  });
});

describe('createPulseKeyframes', () => {
  it('pulses the opacity from 1 down to the given minimum and back', () => {
    const { styles } = createPulseKeyframes(0.3);

    expect(styles.replace(/\s/g, '')).toContain('0%,100%{opacity:1;}50%{opacity:0.3;}');
  });

  it('gives each minimum its own animation', () => {
    expect(createPulseKeyframes(0.3).name).not.toBe(createPulseKeyframes(0.4).name);
  });
});
