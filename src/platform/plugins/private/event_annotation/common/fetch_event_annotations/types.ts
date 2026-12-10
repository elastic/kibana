/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import type { ISearchMethods } from '@kbn/search-types';
import type {
  AggsStart,
  DataViewsContract,
  ExpressionValueSearchContext,
  ISearchStartSearchSource,
} from '@kbn/data-plugin/common';
import type { ExpressionFunctionDefinition, Datatable } from '@kbn/expressions-plugin/common';
import type { IUiSettingsClient } from '@kbn/core-ui-settings-browser';
import type { EventAnnotationGroupOutput } from '../event_annotation_group';

export type FetchEventAnnotationsOutput = Observable<
  Datatable | { rows: never[]; columns: never[]; type: string }
>;

export interface FetchEventAnnotationsArgs {
  groups: EventAnnotationGroupOutput[];
  interval: string;
  autoMaxBuckets?: number;
}

export type FetchEventAnnotationsExpressionFunctionDefinition = ExpressionFunctionDefinition<
  'fetch_event_annotations',
  ExpressionValueSearchContext | null,
  FetchEventAnnotationsArgs,
  FetchEventAnnotationsOutput
>;

/** @internal */
export interface FetchEventAnnotationsStartDependencies {
  aggs: AggsStart;
  dataViews: DataViewsContract;
  searchSource: ISearchStartSearchSource;
  esql: ISearchMethods['esql'];
  getNow?: () => Date;
  uiSettings: IUiSettingsClient;
}
