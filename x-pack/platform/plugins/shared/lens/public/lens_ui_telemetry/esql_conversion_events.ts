/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup, AnalyticsServiceStart, EventTypeOpts } from '@kbn/core/public';
import type { EsqlConversionFailureReason } from '@kbn/lens-common';

export const LENS_ESQL_CONVERSION_EVENT_TYPE = 'lens_esql_conversion';

/**
 * Steps of the DSL -> ES|QL conversion funnel in the Lens editor:
 * - `initiated`: the user opened the "Convert to ES|QL" modal
 * - `cancelled`: the user dismissed the modal without converting
 * - `completed`: the user confirmed the conversion
 * - `saved`: the user saved the chart after converting it
 * - `unavailable`: the convert button is shown but disabled, see `failure_reason`
 */
export type LensEsqlConversionEventName =
  | 'initiated'
  | 'cancelled'
  | 'completed'
  | 'saved'
  | 'unavailable';

export interface LensEsqlConversionEventParams {
  event_name: LensEsqlConversionEventName;
  /** Lens visualization type id, e.g. `lnsXY` */
  visualization_type?: string;
  /** Number of data layers of the chart */
  layer_count?: number;
  /** Whether the chart has annotations that get converted to ES|QL */
  has_query_annotations?: boolean;
  /** Whether any converted layer can return partial rows */
  partial_rows?: boolean;
  /** Whether the chart was created in the same flyout session */
  is_new_panel?: boolean;
  /** Why the conversion is not available, only set for `unavailable` */
  failure_reason?: EsqlConversionFailureReason;
}

export const lensEsqlConversionEventType: EventTypeOpts<LensEsqlConversionEventParams> = {
  eventType: LENS_ESQL_CONVERSION_EVENT_TYPE,
  schema: {
    event_name: {
      type: 'keyword',
      _meta: {
        description:
          'Step of the DSL to ES|QL conversion funnel: initiated, cancelled, completed, saved or unavailable',
      },
    },
    visualization_type: {
      type: 'keyword',
      _meta: {
        description: 'Lens visualization type id of the chart, e.g. lnsXY',
        optional: true,
      },
    },
    layer_count: {
      type: 'short',
      _meta: { description: 'Number of data layers of the chart', optional: true },
    },
    has_query_annotations: {
      type: 'boolean',
      _meta: {
        description: 'Whether the chart has query annotations that are converted to ES|QL',
        optional: true,
      },
    },
    partial_rows: {
      type: 'boolean',
      _meta: {
        description: 'Whether any converted layer can return partial rows',
        optional: true,
      },
    },
    is_new_panel: {
      type: 'boolean',
      _meta: {
        description: 'Whether the chart was created in the same editor flyout session',
        optional: true,
      },
    },
    failure_reason: {
      type: 'keyword',
      _meta: {
        description:
          'Reason why the conversion to ES|QL is not available. Only set when event_name is unavailable',
        optional: true,
      },
    },
  },
};

/** Registers the conversion funnel event type, must be called during `setup`. */
export const registerEsqlConversionEventType = (
  analytics: Pick<AnalyticsServiceSetup, 'registerEventType'>
) => analytics.registerEventType(lensEsqlConversionEventType);

/** Reports one step of the DSL -> ES|QL conversion funnel. */
export const reportEsqlConversionEvent = (
  analytics: Pick<AnalyticsServiceStart, 'reportEvent'>,
  params: LensEsqlConversionEventParams
) => analytics.reportEvent(LENS_ESQL_CONVERSION_EVENT_TYPE, params);
