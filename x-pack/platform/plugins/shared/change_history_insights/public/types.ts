/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType } from 'react';
import type { ObjectInsightsResponse } from '../common';

/** Fetches insights for one object through the plugin's HTTP API. */
export interface ChangeHistoryInsightsFetchProps {
  readonly providerId: string;
  readonly objectId: string;
  readonly limit?: number;
}

/** Renders insights the caller already fetched. */
export interface ChangeHistoryInsightsDataProps {
  readonly data: ObjectInsightsResponse;
}

export type ChangeHistoryInsightsProps =
  | ChangeHistoryInsightsFetchProps
  | ChangeHistoryInsightsDataProps;

export interface GetInsightsParams {
  readonly providerId: string;
  readonly objectId: string;
  readonly limit?: number;
  readonly signal?: AbortSignal;
}

export type ChangeHistoryInsightsPublicSetup = Record<string, never>;

export interface ChangeHistoryInsightsPublicStart {
  readonly ChangeHistoryInsights: ComponentType<ChangeHistoryInsightsProps>;
  readonly getInsights: (params: GetInsightsParams) => Promise<ObjectInsightsResponse>;
}

export type ChangeHistoryInsightsPublicSetupDependencies = Record<string, never>;

export type ChangeHistoryInsightsPublicStartDependencies = Record<string, never>;
