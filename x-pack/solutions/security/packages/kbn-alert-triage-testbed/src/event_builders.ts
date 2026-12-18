/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Fields, SourceBuilder } from './pack';

const DEFAULTS: Record<SourceBuilder, Fields> = {
  aws: {
    'ecs.version': '8.11.0',
    'data_stream.type': 'logs',
    'data_stream.dataset': 'aws.cloudtrail',
    'data_stream.namespace': 'default',
    'event.kind': 'event',
    'event.dataset': 'aws.cloudtrail',
    'event.module': 'aws',
    'event.category': ['iam'],
    'event.outcome': 'success',
    'cloud.provider': 'aws',
    'cloud.region': 'us-east-1',
    'cloud.account.id': '123456789012',
    'aws.cloudtrail.event_type': 'AwsApiCall',
    'aws.cloudtrail.recipient_account_id': '123456789012',
  },
  okta: {
    'ecs.version': '8.11.0',
    'data_stream.type': 'logs',
    'data_stream.dataset': 'okta.system',
    'data_stream.namespace': 'default',
    'event.kind': 'event',
    'event.dataset': 'okta.system',
    'event.module': 'okta',
    'event.category': ['iam'],
    'event.outcome': 'success',
    'okta.outcome.result': 'SUCCESS',
  },
  github: {
    'ecs.version': '8.11.0',
    'data_stream.type': 'logs',
    'data_stream.dataset': 'github.audit',
    'data_stream.namespace': 'default',
    'event.kind': 'event',
    'event.dataset': 'github.audit',
    'event.module': 'github',
    'event.category': ['configuration'],
    'event.type': ['change'],
    'event.outcome': 'success',
    'github.org': 'corp-example',
    'organization.name': 'corp-example',
  },
  gcp: {
    'ecs.version': '8.11.0',
    'data_stream.type': 'logs',
    'data_stream.dataset': 'gcp.audit',
    'data_stream.namespace': 'default',
    'event.kind': 'event',
    'event.dataset': 'gcp.audit',
    'event.module': 'gcp',
    'event.category': ['iam'],
    'event.outcome': 'success',
    'cloud.provider': 'gcp',
  },
  docker: {
    'ecs.version': '8.11.0',
    'data_stream.type': 'logs',
    'data_stream.dataset': 'docker.registry',
    'data_stream.namespace': 'default',
    'event.kind': 'event',
    'event.dataset': 'docker.registry',
    'event.module': 'docker',
    'event.category': ['package'],
    'event.outcome': 'success',
  },
  k8s: {
    'ecs.version': '8.11.0',
    'data_stream.type': 'logs',
    'data_stream.dataset': 'kubernetes.audit_logs',
    'data_stream.namespace': 'default',
    'event.kind': 'event',
    'event.dataset': 'kubernetes.audit_logs',
    'event.module': 'kubernetes',
    'event.category': ['configuration'],
    'event.outcome': 'success',
    'cloud.provider': 'aws',
    'cloud.region': 'us-east-1',
    'orchestrator.type': 'kubernetes',
    'orchestrator.cluster.name': 'prod-us-east-1',
    'kubernetes.audit.stage': 'ResponseComplete',
    'kubernetes.audit.level': 'Metadata',
    'kubernetes.audit.annotations.authorization_k8s_io/decision': 'allow',
  },
};

const STREAMS: Record<SourceBuilder, string> = {
  gcp: 'logs-gcp.audit-default',
  docker: 'logs-docker.registry-default',
  aws: 'logs-aws.cloudtrail-default',
  okta: 'logs-okta.system-default',
  github: 'logs-github.audit-default',
  k8s: 'logs-kubernetes.audit_logs-default',
};

export const streamOf = (builder: SourceBuilder): string => STREAMS[builder];

export const unflatten = (flat: Fields): Record<string, unknown> => {
  const root: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(flat)) {
    const parts = path.split('.');
    let cursor = root;
    parts.slice(0, -1).forEach((part) => {
      const next = cursor[part];
      cursor[part] = next && typeof next === 'object' ? next : {};
      cursor = cursor[part] as Record<string, unknown>;
    });
    cursor[parts[parts.length - 1]] = value;
  }
  return root;
};

const unique = (values: unknown[]): string[] => [
  ...new Set(values.filter((value): value is string => typeof value === 'string' && value !== '')),
];

export const buildEvent = (
  builder: SourceBuilder,
  fields: Fields,
  timestamp: string,
  recordKey: string,
  packLabel: string
): Record<string, unknown> => {
  const merged: Fields = { ...DEFAULTS[builder], ...fields };
  const related = {
    'related.user': unique([merged['user.name'], merged['user.target.name']]),
    'related.ip': unique([merged['source.ip']]),
  };
  return unflatten({
    ...merged,
    ...related,
    '@timestamp': timestamp,
    'labels.pack': packLabel,
    'labels.rec': recordKey,
  });
};
