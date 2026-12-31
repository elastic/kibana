/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NAMESPACES, STREAMS_METRICS_DATA_STREAM } from '../../config/constants';
import { configChecksum, renderManifest } from '../kubernetes/manifests';
import { ensureNamespace, ensureRegistrySecret } from './cluster_prerequisites';
import type { CollectorImage } from './collector_image';
import { getInClusterElasticsearchUrl } from './controller_values';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

export const INDEX_DEPLOYMENT_NAME = 'motel-index-collector';

/**
 * The index collector, which turns the metrics on Kafka into documents in
 * `metrics-streams.otel-default`. See `assets/k8s/index_collector.yaml` for how it differs
 * from the hosted one and why.
 */
export const createIndexCollector = (
  context: PlatformContext,
  image: CollectorImage
): PlatformComponent => {
  const { settings, targetId, kubectl } = context;
  const namespace = NAMESPACES.indexCollector;
  const deploymentRef = { kind: 'deployment', name: INDEX_DEPLOYMENT_NAME, namespace };

  return {
    name: 'index collector',

    async ensure() {
      const { username, password } = settings.elasticsearch;
      const values = {
        NAMESPACE: namespace,
        TARGET_ID: targetId,
        IMAGE: image.reference,
        ES_URL: getInClusterElasticsearchUrl(targetId),
        ES_AUTHORIZATION: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
      };

      await ensureNamespace(kubectl, namespace);
      await ensureRegistrySecret(kubectl, targetId, namespace);
      await kubectl.apply(
        renderManifest('k8s/index_collector.yaml', {
          ...values,
          CONFIG_CHECKSUM: configChecksum(...Object.values(values)),
        })
      );
      await kubectl.waitForRollout(INDEX_DEPLOYMENT_NAME, namespace);
    },

    async check(): Promise<CheckResult> {
      const label = 'Index collector (metrics from Kafka to Elasticsearch)';
      const deployment = await kubectl.get(deploymentRef);
      if (!deployment || Number(deployment.status?.readyReplicas ?? 0) === 0) {
        return { state: 'missing', label, fix: 'run `setup`' };
      }
      return {
        state: 'ok',
        label,
        detail: `motel.events.metrics.${targetId} -> ${STREAMS_METRICS_DATA_STREAM}`,
      };
    },

    async remove() {
      await kubectl.delete({ kind: 'namespace', name: namespace });
    },
  };
};
