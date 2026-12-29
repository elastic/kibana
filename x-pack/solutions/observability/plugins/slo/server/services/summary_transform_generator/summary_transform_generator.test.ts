/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSLO, createSLOWithTimeslicesBudgetingMethod } from '../fixtures/slo';
import { monthlyCalendarAligned, sevenDaysRolling } from '../fixtures/time_window';
import { generateSummaryTransform } from './summary_transform_generator';

describe('SummaryTransformGenerator', () => {
  describe('project_routing', () => {
    it('adds project_routing to the source when isServerless and isCpsAvailable (occurrences)', () => {
      const slo = createSLO({ id: 'irrelevant', budgetingMethod: 'occurrences' });
      const ctx = { isServerless: true, isCpsAvailable: true };
      expect(generateSummaryTransform(slo, ctx).source.project_routing).toBe('_alias:_origin');
    });

    it('omits project_routing from the source when isServerless is false (occurrences)', () => {
      const slo = createSLO({ id: 'irrelevant', budgetingMethod: 'occurrences' });
      const ctx = { isServerless: false, isCpsAvailable: false };
      expect(generateSummaryTransform(slo, ctx).source.project_routing).toBeUndefined();
    });

    it('omits project_routing from the source when isCpsAvailable is false (occurrences)', () => {
      const slo = createSLO({ id: 'irrelevant', budgetingMethod: 'occurrences' });
      const ctx = { isServerless: true, isCpsAvailable: false };
      expect(generateSummaryTransform(slo, ctx).source.project_routing).toBeUndefined();
    });

    it('adds project_routing to the source when isServerless and isCpsAvailable (timeslices rolling)', () => {
      const slo = createSLOWithTimeslicesBudgetingMethod({
        id: 'irrelevant',
        timeWindow: sevenDaysRolling(),
      });
      const ctx = { isServerless: true, isCpsAvailable: true };
      expect(generateSummaryTransform(slo, ctx).source.project_routing).toBe('_alias:_origin');
    });

    it('adds project_routing to the source when isServerless and isCpsAvailable (timeslices calendar-aligned)', () => {
      const slo = createSLOWithTimeslicesBudgetingMethod({
        id: 'irrelevant',
        timeWindow: monthlyCalendarAligned(),
      });
      const ctx = { isServerless: true, isCpsAvailable: true };
      expect(generateSummaryTransform(slo, ctx).source.project_routing).toBe('_alias:_origin');
    });
  });
});
