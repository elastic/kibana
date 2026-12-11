/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewSpec } from '@kbn/data-views-plugin/common';
import type { AggregateQuery, Filter, Query, TimeRange } from '@kbn/es-query';
import type { getEsqlControls } from '@kbn/esql-controls-utils';
import type { PublishingSubject } from '@kbn/presentation-publishing';

/** The Discover locator params a panel opens Discover with. */
export interface PanelDiscoverParams {
  dataViewSpec?: DataViewSpec;
  query?: Query | AggregateQuery;
  filters?: Filter[];
  timeRange?: TimeRange;
  columns?: string[];
  esqlControls?: ReturnType<typeof getEsqlControls>;
  esqlApproximation?: boolean;
}

/** A panel that Discover's "Explore in Discover" action can open. */
export interface PublishesDiscoverParams {
  /** Whether the panel can be opened in Discover right now. */
  canOpenInDiscover$: PublishingSubject<boolean>;
  getDiscoverParams: () => Promise<PanelDiscoverParams | undefined>;
}

export const apiPublishesDiscoverParams = (
  unknownApi: unknown
): unknownApi is PublishesDiscoverParams =>
  Boolean(
    unknownApi &&
    (unknownApi as PublishesDiscoverParams).canOpenInDiscover$ !== undefined &&
    typeof (unknownApi as PublishesDiscoverParams).getDiscoverParams === 'function'
  );
