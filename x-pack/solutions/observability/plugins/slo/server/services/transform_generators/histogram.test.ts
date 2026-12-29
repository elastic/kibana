/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { twoMinute } from '../fixtures/duration';
import {
  createHistogramIndicator,
  createSLO,
  createSLOWithTimeslicesBudgetingMethod,
} from '../fixtures/slo';
import { ALL_PROJECT_ROUTING, LOCAL_PROJECT_ROUTING } from '../../../common/project_routings';
import { generateHistogramTransform } from './histogram';
import { dataViewsService } from '@kbn/data-views-plugin/server/mocks';

const SPACE_ID = 'custom-space';
const ctx = {
  spaceId: SPACE_ID,
  dataViewsService,
  isServerless: false,
  isCpsAvailable: false,
};

describe('Histogram Transform Generator', () => {
  describe('validation', () => {
    it('throws when the good filter is invalid', async () => {
      const anSLO = createSLO({
        indicator: createHistogramIndicator({
          good: {
            field: 'latency',
            aggregation: 'range',
            from: 0,
            to: 100,
            filter: 'foo:',
          },
        }),
      });

      await expect(generateHistogramTransform(anSLO, ctx)).rejects.toThrow(/Invalid KQL: foo:/);
    });

    it('throws when the total filter is invalid', async () => {
      const anSLO = createSLO({
        indicator: createHistogramIndicator({
          good: {
            field: 'latency',
            aggregation: 'value_count',
            filter: 'foo:',
          },
        }),
      });

      await expect(generateHistogramTransform(anSLO, ctx)).rejects.toThrow(/Invalid KQL: foo:/);
    });

    it('throws when the query_filter is invalid', async () => {
      const anSLO = createSLO({
        indicator: createHistogramIndicator({ filter: '{ kql.query: invalid' }),
      });
      await expect(generateHistogramTransform(anSLO, ctx)).rejects.toThrow(/Invalid KQL/);
    });
  });

  it('returns the expected transform params with every specified indicator params', async () => {
    const anSLO = createSLO({ id: 'irrelevant', indicator: createHistogramIndicator() });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform).toMatchSnapshot();
  });

  it('returns the expected transform params for timeslices slo', async () => {
    const anSLO = createSLOWithTimeslicesBudgetingMethod({
      id: 'irrelevant',
      indicator: createHistogramIndicator(),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform).toMatchSnapshot();
  });

  it('returns the expected transform params for timeslices slo using timesliceTarget = 0', async () => {
    const anSLO = createSLOWithTimeslicesBudgetingMethod({
      id: 'irrelevant',
      indicator: createHistogramIndicator(),
      objective: {
        target: 0.98,
        timesliceTarget: 0,
        timesliceWindow: twoMinute(),
      },
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform).toMatchSnapshot();
  });

  it('filters the source using the kql query', async () => {
    const anSLO = createSLO({
      indicator: createHistogramIndicator({ filter: 'labels.groupId: group-4' }),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform.source.query).toMatchSnapshot();
  });

  it('uses the provided index', async () => {
    const anSLO = createSLO({
      indicator: createHistogramIndicator({ index: 'my-own-index*' }),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform.source.index).toBe('my-own-index*');
  });

  it('uses the provided timestampField', async () => {
    const anSLO = createSLO({
      indicator: createHistogramIndicator({
        timestampField: 'my-date-field',
      }),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform.sync?.time?.field).toBe('my-date-field');
    // @ts-ignore
    expect(transform.pivot?.group_by['@timestamp'].date_histogram.field).toBe('my-date-field');
  });

  it('aggregates using the numerator equation', async () => {
    const anSLO = createSLO({
      indicator: createHistogramIndicator(),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform.pivot!.aggregations!['slo.numerator']).toMatchSnapshot();
  });

  it('aggregates using the numerator equation with filter', async () => {
    const anSLO = createSLO({
      indicator: createHistogramIndicator({
        good: {
          field: 'latency',
          aggregation: 'range',
          from: 0,
          to: 100,
          filter: 'foo: "bar"',
        },
      }),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform.pivot!.aggregations!['slo.numerator']).toMatchSnapshot();
  });

  it('aggregates using the denominator equation', async () => {
    const anSLO = createSLO({
      indicator: createHistogramIndicator(),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform.pivot!.aggregations!['slo.denominator']).toMatchSnapshot();
  });

  it('aggregates using the denominator equation with filter', async () => {
    const anSLO = createSLO({
      indicator: createHistogramIndicator({
        total: {
          field: 'latency',
          aggregation: 'value_count',
          filter: 'foo: "bar"',
        },
      }),
    });
    const transform = await generateHistogramTransform(anSLO, ctx);

    expect(transform.pivot!.aggregations!['slo.denominator']).toMatchSnapshot();
  });

  it("overrides the range filter when 'preventInitialBackfill' is true", async () => {
    const slo = createSLO({
      indicator: createHistogramIndicator(),
      settings: {
        frequency: twoMinute(),
        syncDelay: twoMinute(),
        preventInitialBackfill: true,
        preventCrossProjectSearch: false,
      },
    });

    const transform = await generateHistogramTransform(slo, ctx);

    // @ts-ignore
    const rangeFilter = transform.source.query.bool.filter.find((f) => 'range' in f);

    expect(rangeFilter).toEqual({
      range: {
        log_timestamp: {
          gte: 'now-300s/m', // 2m + 2m + 60s
        },
      },
    });
  });

  it('fetches the indicator data view once', async () => {
    dataViewsService.get.mockClear();
    dataViewsService.get.mockRejectedValueOnce(new Error('Not found'));
    const anSLO = createSLO({
      indicator: createHistogramIndicator({ dataViewId: 'my-data-view' }),
    });

    await generateHistogramTransform(anSLO, ctx);

    expect(dataViewsService.get).toHaveBeenCalledTimes(1);
    expect(dataViewsService.get).toHaveBeenCalledWith('my-data-view');
  });

  describe('project_routing', () => {
    const cpsCtx = {
      spaceId: SPACE_ID,
      dataViewsService,
      isServerless: true,
      isCpsAvailable: true,
    };

    const sloWithSettings = (settings: {
      projectRoutings?: string | null;
      preventCrossProjectSearch?: boolean;
    }) => {
      const slo = createSLO({ indicator: createHistogramIndicator() });
      return {
        ...slo,
        settings: {
          syncDelay: slo.settings.syncDelay,
          frequency: slo.settings.frequency,
          preventInitialBackfill: slo.settings.preventInitialBackfill,
          ...settings,
        },
      };
    };

    it('uses origin routing for legacy preventCrossProjectSearch true', async () => {
      const transform = await generateHistogramTransform(
        sloWithSettings({ preventCrossProjectSearch: true }),
        cpsCtx
      );
      expect(transform.source.project_routing).toBe(LOCAL_PROJECT_ROUTING);
    });

    it('uses all-projects routing when both routing fields are unset', async () => {
      const transform = await generateHistogramTransform(sloWithSettings({}), cpsCtx);
      expect(transform.source.project_routing).toBe(ALL_PROJECT_ROUTING);
    });

    it('uses all-projects routing when preventCrossProjectSearch is false', async () => {
      const transform = await generateHistogramTransform(
        sloWithSettings({ preventCrossProjectSearch: false }),
        cpsCtx
      );
      expect(transform.source.project_routing).toBe(ALL_PROJECT_ROUTING);
    });

    it('lets stored projectRoutings win', async () => {
      const transform = await generateHistogramTransform(
        sloWithSettings({
          projectRoutings: '_id:p1 AND _id:p2',
          preventCrossProjectSearch: true,
        }),
        cpsCtx
      );
      expect(transform.source.project_routing).toBe('_id:p1 AND _id:p2');
    });
  });
});
