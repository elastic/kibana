/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { canProvideStatsForField, canProvideExamplesForField } from './can_provide_stats';
import { stubLogstashDataView as dataView } from '@kbn/data-views-plugin/common/data_view.stub';

describe('can_provide_stats', function () {
  describe('canProvideStatsForField', function () {
    it('works for data view fields', function () {
      expect(canProvideStatsForField(dataView.fields.getByName('extension.keyword')!)).toBe(true);
      expect(canProvideStatsForField(dataView.fields.getByName('non-sortable')!)).toBe(true);
      expect(canProvideStatsForField(dataView.fields.getByName('bytes')!)).toBe(true);
      expect(canProvideStatsForField(dataView.fields.getByName('ip')!)).toBe(true);
      expect(canProvideStatsForField(dataView.fields.getByName('ssl')!)).toBe(true);
      expect(canProvideStatsForField(dataView.fields.getByName('@timestamp')!)).toBe(true);
      expect(canProvideStatsForField(dataView.fields.getByName('geo.coordinates')!)).toBe(true);
      expect(canProvideStatsForField(dataView.fields.getByName('request_body')!)).toBe(false);
    });
  });

  describe('canProvideExamplesForField', function () {
    it('works for data view fields', function () {
      expect(canProvideExamplesForField(dataView.fields.getByName('non-sortable')!)).toBe(true);
      expect(canProvideExamplesForField(dataView.fields.getByName('geo.coordinates')!)).toBe(true);
    });
  });
});
