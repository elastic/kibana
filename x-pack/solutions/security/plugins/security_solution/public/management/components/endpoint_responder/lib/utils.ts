/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  ResponseActionParametersWithEntityId,
  ResponseActionParametersWithPid,
  ResponseActionParametersWithProcessName,
} from '@kbn/security-solution-endpoint-common';

export const parsedKillOrSuspendParameter = (
  parameters: {
    pid?: string[];
    entityId?: string[];
    processName?: string[];
  },
  /** Only applicable to the `kill-process` command for the `endpoint` agent type */
  killDescendants?: boolean
):
  | ResponseActionParametersWithPid
  | ResponseActionParametersWithEntityId
  | ResponseActionParametersWithProcessName => {
  if (parameters.pid) {
    return {
      pid: Number(parameters.pid[0]),
      ...(killDescendants ? { kill_descendants: true } : {}),
    };
  }

  if (parameters.processName) {
    return {
      process_name: parameters.processName[0] ?? '',
    };
  }

  return {
    entity_id: parameters?.entityId?.[0] ?? '',
    ...(killDescendants ? { kill_descendants: true } : {}),
  };
};

const UNIT_TO_SECONDS = (value: number) => ({
  h: (): number => value * 60 * 60,
  m: (): number => value * 60,
  s: (): number => value,
});

const convertToSeconds = (value: number, unit: 'h' | 'm' | 's'): number =>
  UNIT_TO_SECONDS(value)[unit]();

const EXECUTE_TIMEOUT_REGEX = /^\d+(?=(h|m|s){1}$)/;
export const validateUnitOfTime = (value: string): boolean => EXECUTE_TIMEOUT_REGEX.test(value);

/**
 * Parses and converts a timeout string into a numerical value representing seconds.
 */
export const parsedExecuteTimeout = (timeout?: string): undefined | number => {
  const timeoutMatch = timeout?.trim().match(EXECUTE_TIMEOUT_REGEX);
  if (!timeoutMatch) {
    return;
  }

  return convertToSeconds(Number(timeoutMatch[0]), timeoutMatch[1] as 'h' | 'm' | 's');
};
