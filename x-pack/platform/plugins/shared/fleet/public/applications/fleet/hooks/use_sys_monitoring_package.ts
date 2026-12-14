/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FLEET_HOSTMETRICS_OTEL_PACKAGE, FLEET_SYSTEM_PACKAGE } from '../../../../common';
import { outputType } from '../../../../common/constants';
import { useGetOutputs } from '../../../hooks';

/**
 * Whether the agent policy's data output is OTLP, in which case Fleet adds the OTel host metrics
 * input package instead of the `system` package for system monitoring.
 * The default data output is used when `dataOutputId` is not set.
 * `isLoading` is true until the outputs are fetched; `isOtlpDataOutput` is false meanwhile.
 */
export const useIsOtlpDataOutput = (
  dataOutputId?: string | null
): { isOtlpDataOutput: boolean; isLoading: boolean } => {
  const { data: outputsData, isLoading } = useGetOutputs();
  const dataOutput = outputsData?.items.find((output) =>
    dataOutputId ? output.id === dataOutputId : output.is_default
  );

  return { isOtlpDataOutput: dataOutput?.type === outputType.Otlp, isLoading };
};

/**
 * Package that Fleet adds to a new agent policy for system monitoring, depending on its data output.
 */
export const getSysMonitoringPackageName = (isOtlpDataOutput: boolean): string =>
  isOtlpDataOutput ? FLEET_HOSTMETRICS_OTEL_PACKAGE : FLEET_SYSTEM_PACKAGE;
