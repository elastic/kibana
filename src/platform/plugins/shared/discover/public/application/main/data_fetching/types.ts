/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  type Query,
  type AggregateQuery,
  type Filter,
  type TimeRange,
  type ProjectRouting,
} from '@kbn/es-query';
import { type Adapters } from '@kbn/inspector-plugin/common';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { type DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { IUiSettingsClient } from '@kbn/core/public';
import type { EsqlSource } from '@kbn/data-source';
import type { ScopedProfilesManager } from '../../../context_awareness';

export interface FetchEsqlParams {
  query: AggregateQuery;
  inputQuery?: Query;
  filters?: Filter[];
  timeRange?: TimeRange;
  /** Time field comes from this source. Table columns, including `isNull`, are written onto it. */
  esqlSource?: EsqlSource;
  abortSignal?: AbortSignal;
  inspectorAdapters: Adapters;
  data: DataPublicPluginStart;
  /** Source of the `dateFormat:tz` time zone sent with the request */
  uiSettings: IUiSettingsClient;
  scopedProfilesManager: ScopedProfilesManager;
  esqlVariables?: ESQLControlVariable[];
  searchSessionId?: string;
  projectRouting?: ProjectRouting;
  esqlApproximation: boolean;
  /** Rows per page, sent as `max_rows` to the streaming API */
  maxRows?: number;
  /** Read the next page of a stored stream instead of running the query again */
  continuation?: {
    streamId: string;
    offset: number;
    /** Rows already loaded, so the ids of the new records go on from there */
    startIndex: number;
  };
  inspectorConfig?: {
    title: string;
    description: string;
  };
}
