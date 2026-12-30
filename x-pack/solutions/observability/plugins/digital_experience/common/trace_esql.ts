/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRACE_ID } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { OTEL_TRACES_INDEX } from './otel_data';

/** The cluster alias every pattern of an index expression is on, or `undefined` for this one. */
const clusterOf = (indices: readonly string[]): string | undefined => {
  const aliases = new Set(
    indices.map((index) => {
      const pattern = index.replace(/^-/, '');
      const separatorAt = pattern.indexOf(':');
      return separatorAt < 0 ? '' : pattern.slice(0, separatorAt);
    })
  );
  const [alias] = aliases;
  return aliases.size === 1 && alias ? alias : undefined;
};

/**
 * The spans of one trace in the order they started, to read in Discover: where APM has no trace to
 * open because no service reported a transaction, as with the spans of an OpenTelemetry SDK. It
 * reads the indices the backend spans were counted in, and the OTel trace indices for the app's
 * own spans, on the cluster the backend spans were counted on when that is a remote one, or on
 * `cluster`, the remote cluster the request was read from, without backend indices. Under
 * cross-project search, `projectRouting` routes it to the projects the view read, as Discover would
 * otherwise use its own picker's. `trace.id` is the field of APM Server's spans and an alias in the
 * OTel indices.
 */
export const traceSpansQuery = (
  traceId: string,
  backendIndices?: string | null,
  requestCluster?: string,
  projectRouting?: string
): string => {
  const backend = (backendIndices?.split(',') ?? []).map((index) => index.trim()).filter(Boolean);
  const cluster = backend.length > 0 ? clusterOf(backend) : requestCluster;
  const indices = [
    ...new Set([...backend, cluster ? `${cluster}:${OTEL_TRACES_INDEX}` : OTEL_TRACES_INDEX]),
  ];
  return [
    ...(projectRouting ? [`SET project_routing = ${escapeStringValue(projectRouting)};`] : []),
    `FROM ${indices.join(',')}`,
    `| WHERE ${TRACE_ID} == ${escapeStringValue(traceId)}`,
    '| SORT @timestamp ASC',
  ].join('\n');
};
