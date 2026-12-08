/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlTable } from '../../esql_request';
import { END_STAGE_FUNCTIONS } from './types';
import type { EndStageFunction, ExceptionFunctionUsage } from './types';

type ClusterDetails = NonNullable<NonNullable<EsqlTable['_clusters']>['details']>;

/** The name that a cluster reports for each function when its version does not know it (`Unknown NamedWriteable [...][MvContains]`). */
const CLASS_NAMES: Readonly<Record<EndStageFunction, string>> = {
  MV_CONTAINS: 'MvContains',
  MV_INTERSECTS: 'MvIntersects',
  MV_LIKE: 'MvLike',
  MV_IN_RANGE: 'MvInRange',
};

const UNKNOWN_WRITEABLE = /Unknown NamedWriteable \[[^\]]*\]\[(\w+)\]/;

/** The functions that the query calls. A call inside a quoted value counts too, which only makes the failure fall back to the generic warning. */
const getFunctionsInQuery = (query: string): ReadonlySet<EndStageFunction> =>
  new Set(END_STAGE_FUNCTIONS.filter((fn) => new RegExp(`\\b${fn}\\s*\\(`, 'i').test(query)));

export interface ExceptionStageCcsFailure {
  cluster: string;
  /** The functions of the exceptions that the cluster does not know, in the order of `END_STAGE_FUNCTIONS`. */
  functions: EndStageFunction[];
  /** The exception items and entries that need those functions. */
  usages: ExceptionFunctionUsage[];
}

/**
 * Finds the cluster failures that the exceptions at the end of the query cause: a cluster that does not know a function that only the
 * exceptions call. A function that the rule query calls too is left out, because the cluster fails without the exceptions as well. The
 * failures that are not caused by the exceptions are returned in `remainingDetails`, for the generic warning.
 */
export const getExceptionStageCcsFailures = ({
  details,
  usages,
  ruleQuery,
}: {
  details: ClusterDetails | undefined;
  usages: readonly ExceptionFunctionUsage[];
  ruleQuery: string;
}): { failures: ExceptionStageCcsFailure[]; remainingDetails: ClusterDetails } => {
  const functionsInQuery = getFunctionsInQuery(ruleQuery);
  const functionsByClassName = new Map(
    END_STAGE_FUNCTIONS.filter(
      (fn) => usages.some((usage) => usage.function === fn) && !functionsInQuery.has(fn)
    ).map((fn) => [CLASS_NAMES[fn], fn])
  );

  const failures: ExceptionStageCcsFailure[] = [];
  const remainingDetails: ClusterDetails = {};
  for (const [cluster, detail] of Object.entries(details ?? {})) {
    const caused = new Set<EndStageFunction>();
    const others = [];
    for (const failure of detail?.failures ?? []) {
      const className = UNKNOWN_WRITEABLE.exec(failure.reason?.reason ?? '')?.[1];
      const fn = className == null ? undefined : functionsByClassName.get(className);
      if (fn == null) {
        others.push(failure);
      } else {
        caused.add(fn);
      }
    }
    if (caused.size > 0) {
      failures.push({
        cluster,
        functions: END_STAGE_FUNCTIONS.filter((fn) => caused.has(fn)),
        usages: usages.filter(({ function: fn }) => caused.has(fn)),
      });
    }
    if (others.length > 0) {
      remainingDetails[cluster] = { ...detail, failures: others };
    }
  }
  return { failures, remainingDetails };
};
