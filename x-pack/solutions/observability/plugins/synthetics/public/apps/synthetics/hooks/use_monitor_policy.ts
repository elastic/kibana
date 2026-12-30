/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useFetcher } from '@kbn/observability-shared-plugin/public';
import type { MonitorTypeEnum } from '../../../../common/runtime_types';
import { getMonitorPolicy } from '../state/settings/api';
import { useGetUrlParams } from './use_url_params';

/** The monitor policy of the space that monitors are saved to, `undefined` while loading. */
export const useMonitorPolicy = () => {
  const { spaceId } = useGetUrlParams();
  return useFetcher(() => getMonitorPolicy(spaceId), [spaceId]).data;
};

/** Minimum check interval in seconds of a monitor type, `0` when there is none. */
export const useMinimumCheckInterval = (monitorType: MonitorTypeEnum): number =>
  useMonitorPolicy()?.minimumCheckIntervals[monitorType] ?? 0;
