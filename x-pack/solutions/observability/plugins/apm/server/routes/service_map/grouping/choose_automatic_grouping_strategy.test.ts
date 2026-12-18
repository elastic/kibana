/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttributeGroupingSource, ServiceGroupingSource } from '@kbn/apm-types';
import { chooseAutomaticGroupingStrategy } from './choose_automatic_grouping_strategy';
import { ATTRIBUTE_MARGIN, ATTRIBUTE_TIE_RANK } from './constants';

const strategy = (source: ServiceGroupingSource, passes: boolean, score: number) => ({
  source,
  passes,
  score,
});

describe('chooseAutomaticGroupingStrategy', () => {
  it('shows passing saved groups, even over a higher score', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [
          strategy('calls', true, 0.9),
          strategy('savedGroups', true, 0.4),
          strategy('service.namespace', true, 0.9),
        ],
      })
    ).toBe('savedGroups');
  });

  it('passes over saved groups that fail, whatever their score', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [
          strategy('calls', true, 0.6),
          strategy('savedGroups', false, 0.9),
          strategy('service.namespace', true, 0.7),
        ],
      })
    ).toBe('service.namespace');
  });

  it('shows a passing attribute that scores a little less than grouping by calls', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [
          strategy('calls', true, 0.7),
          strategy('kubernetes.namespace', true, 0.7 - ATTRIBUTE_MARGIN / 2),
        ],
      })
    ).toBe('kubernetes.namespace');
  });

  it('shows a passing attribute that scores exactly the margin less than grouping by calls', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [
          strategy('calls', true, 0.7),
          strategy('namePrefix', true, 0.7 - ATTRIBUTE_MARGIN),
        ],
      })
    ).toBe('namePrefix');
  });

  it('shows grouping by calls when attributes score more than the margin less', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [
          strategy('calls', true, 0.7),
          strategy('service.namespace', true, 0.7 - ATTRIBUTE_MARGIN * 2),
        ],
      })
    ).toBe('calls');
  });

  it('shows any passing attribute when grouping by calls fails', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [strategy('calls', false, 0.9), strategy('namePrefix', true, 0.2)],
      })
    ).toBe('namePrefix');
  });

  it('passes over attributes that fail, whatever their score', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [strategy('calls', true, 0.5), strategy('service.namespace', false, 0.9)],
      })
    ).toBe('calls');
  });

  it('shows the best-scoring of the attributes that qualify', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [
          strategy('calls', true, 0.7),
          strategy('service.namespace', true, 0.68),
          strategy('kubernetes.namespace', true, 0.72),
          strategy('namePrefix', true, 0.69),
        ],
      })
    ).toBe('kubernetes.namespace');
  });

  it('breaks an exact tie between attributes by preference, not by the order listed', () => {
    // every attribute, by rank
    const attributes = (Object.keys(ATTRIBUTE_TIE_RANK) as AttributeGroupingSource[]).sort(
      (a, b) => ATTRIBUTE_TIE_RANK[a] - ATTRIBUTE_TIE_RANK[b]
    );

    // each attribute in turn tied with the ones after it, listed least preferred first
    attributes.forEach((preferred, index) => {
      const tied = attributes
        .slice(index)
        .reverse()
        .map((source) => strategy(source, true, 0.7));

      expect(
        chooseAutomaticGroupingStrategy({ strategies: [strategy('calls', true, 0.7), ...tied] })
      ).toBe(preferred);
    });
  });

  it('shows grouping by calls when nothing passes', () => {
    expect(
      chooseAutomaticGroupingStrategy({
        strategies: [
          strategy('calls', false, 0.3),
          strategy('savedGroups', false, 0.5),
          strategy('service.namespace', false, 0.5),
        ],
      })
    ).toBe('calls');
  });

  it('throws when grouping by calls is missing', () => {
    expect(() =>
      chooseAutomaticGroupingStrategy({ strategies: [strategy('service.namespace', true, 0.9)] })
    ).toThrow('Grouping by calls is missing');
  });
});
