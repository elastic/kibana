/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EsqlQuery, Walker, isFunctionExpression, isIdentifier } from '@elastic/esql';

const TIME_ZONE_SETTING = 'time_zone';

/**
 * Whether Kibana can round the date buckets of an ES|QL query like Elasticsearch does. The bucket
 * metadata reports only the interval, so the buckets can't be rounded when the query sets its own
 * time zone with `SET time_zone`, or uses `TSTEP` or `PROMQL`, whose buckets sit on a UTC grid
 * anchored at the start of the range and are keyed by their end.
 */
export const canRoundEsqlBuckets = (query: string): boolean => {
  const { ast } = EsqlQuery.fromSrc(query);
  const setsTimeZone = (ast.header ?? []).some(
    (instruction) =>
      instruction.args.find(isFunctionExpression)?.args.find(isIdentifier)?.name ===
      TIME_ZONE_SETTING
  );
  const usesPromql = ast.commands.some(({ name }) => name === 'promql');
  return !setsTimeZone && !usesPromql && !Walker.hasFunction(ast, 'tstep');
};
