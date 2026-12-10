/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntForThreatResult } from '@kbn/alertzero-common';

/**
 * Whether IOC Hunt searched the environment: it queried at least one indicator, or its search
 * returned a hit. A technique-id lookup on alert fields that matched nothing does not count,
 * because it says nothing about the environment's own telemetry.
 */
export const tier1SearchedEnvironment = (tier1: HuntForThreatResult): boolean =>
  (tier1.searched_ioc_count ?? 0) > 0 || tier1.counts.total_hits > 0;
