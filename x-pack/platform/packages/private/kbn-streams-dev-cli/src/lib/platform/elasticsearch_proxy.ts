/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import { CA_CERT_PATH } from '@kbn/dev-utils';
import { NAMESPACES } from '../../config/constants';
import { configChecksum, indentBlock, renderManifest } from '../kubernetes/manifests';
import { getInClusterElasticsearchUrl } from './controller_values';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

const PROXY_DEPLOYMENT = 'elasticsearch-proxy';
/** How a kind pod reaches a port published on the developer's machine. */
const HOST_FROM_CLUSTER = 'host.docker.internal';

/**
 * Gives the project's Elasticsearch its in-cluster address. See `assets/k8s/es_proxy.yaml`
 * for why a proxy and not TLS overrides in each collector's configuration.
 */
export const createElasticsearchProxy = (context: PlatformContext): PlatformComponent => {
  const { settings, targetId, kubectl, log } = context;
  const namespace = NAMESPACES.elasticsearch;
  const serviceRef = { kind: 'service', name: targetId, namespace };

  return {
    name: 'Elasticsearch proxy',

    async ensure() {
      // An earlier dev flow pointed this name straight at the host with an ExternalName
      // Service. A Service cannot change type in place, so that one has to go first.
      const existing = await kubectl.get(serviceRef);
      if (existing?.spec?.type === 'ExternalName') {
        log.debug(`Replacing ExternalName Service ${namespace}/${targetId}`);
        await kubectl.delete(serviceRef);
      }

      const caPem = Fs.readFileSync(CA_CERT_PATH, 'utf8');
      const port = new URL(settings.elasticsearch.url).port || '9200';
      await kubectl.apply(
        renderManifest('k8s/es_proxy.yaml', {
          NAMESPACE: namespace,
          TARGET_ID: targetId,
          ES_HOST: HOST_FROM_CLUSTER,
          ES_PORT: port,
          // The template indents the first line itself, which keeps it valid YAML.
          ES_CA_PEM: indentBlock(caPem, 4).trimStart(),
          CONFIG_CHECKSUM: configChecksum(caPem, port),
        })
      );
      await kubectl.waitForRollout(PROXY_DEPLOYMENT, namespace);
    },

    async check(): Promise<CheckResult> {
      const label = 'Elasticsearch reachable from the cluster';
      const [service, deployment] = await Promise.all([
        kubectl.get(serviceRef),
        kubectl.get({ kind: 'deployment', name: PROXY_DEPLOYMENT, namespace }),
      ]);
      const ready = Number(deployment?.status?.readyReplicas ?? 0) > 0;
      if (service && service.spec?.type !== 'ExternalName' && ready) {
        return {
          state: 'ok',
          label,
          detail: `${getInClusterElasticsearchUrl(targetId)} -> ${HOST_FROM_CLUSTER}`,
        };
      }
      return { state: 'missing', label, fix: 'run `setup`' };
    },

    async remove() {
      await kubectl.delete(serviceRef);
      await kubectl.delete({ kind: 'deployment', name: PROXY_DEPLOYMENT, namespace });
      await kubectl.delete({ kind: 'configmap', name: PROXY_DEPLOYMENT, namespace });
    },
  };
};
