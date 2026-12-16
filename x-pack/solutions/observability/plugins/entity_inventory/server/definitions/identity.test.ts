/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { euid } from '@kbn/entity-store/common/euid_helpers';
import { KUBERNETES_DEFINITIONS } from './kubernetes';

// Pins the identity of every registered Kubernetes type: a change to a type's snapshots or ids
// renames every entity id of that type.

type IdCase = readonly [description: string, doc: Record<string, unknown>, id: string | undefined];

const cluster = { cluster: { name: 'kind' } } as const;

const ID_CASES: Readonly<Record<string, readonly IdCase[]>> = {
  'k8s.node': [
    [
      'cluster and name',
      { orchestrator: cluster, kubernetes: { node: { name: 'worker-1' } } },
      'k8s.node:kind/worker-1',
    ],
    [
      'name without a cluster name',
      { kubernetes: { node: { name: 'worker-1' } } },
      'k8s.node:worker-1',
    ],
    ['cluster without the node name', { orchestrator: cluster, kubernetes: {} }, undefined],
  ],
  'k8s.namespace': [
    [
      'cluster and name',
      { orchestrator: cluster, kubernetes: { namespace: 'default' } },
      'k8s.namespace:kind/default',
    ],
    [
      'name without a cluster name',
      { kubernetes: { namespace: 'default' } },
      'k8s.namespace:default',
    ],
    ['cluster without the namespace', { orchestrator: cluster, kubernetes: {} }, undefined],
  ],
  'k8s.deployment': [
    [
      'cluster, namespace and name',
      { orchestrator: cluster, kubernetes: { namespace: 'default', deployment: { name: 'api' } } },
      'k8s.deployment:kind/default/api',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'default', deployment: { name: 'api' } } },
      'k8s.deployment:default/api',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { deployment: { name: 'api' } } },
      undefined,
    ],
    [
      'no deployment name',
      { orchestrator: cluster, kubernetes: { namespace: 'default' } },
      undefined,
    ],
  ],
  'k8s.replicaset': [
    [
      'cluster, namespace and name',
      {
        orchestrator: cluster,
        kubernetes: { namespace: 'default', replicaset: { name: 'api-7d9f' } },
      },
      'k8s.replicaset:kind/default/api-7d9f',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'default', replicaset: { name: 'api-7d9f' } } },
      'k8s.replicaset:default/api-7d9f',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { replicaset: { name: 'api-7d9f' } } },
      undefined,
    ],
    [
      'no replicaset name',
      { orchestrator: cluster, kubernetes: { namespace: 'default' } },
      undefined,
    ],
  ],
  'k8s.statefulset': [
    [
      'cluster, namespace and name',
      { orchestrator: cluster, kubernetes: { namespace: 'default', statefulset: { name: 'db' } } },
      'k8s.statefulset:kind/default/db',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'default', statefulset: { name: 'db' } } },
      'k8s.statefulset:default/db',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { statefulset: { name: 'db' } } },
      undefined,
    ],
    [
      'no statefulset name',
      { orchestrator: cluster, kubernetes: { namespace: 'default' } },
      undefined,
    ],
  ],
  'k8s.daemonset': [
    [
      'cluster, namespace and name',
      {
        orchestrator: cluster,
        kubernetes: { namespace: 'kube-system', daemonset: { name: 'kube-proxy' } },
      },
      'k8s.daemonset:kind/kube-system/kube-proxy',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'kube-system', daemonset: { name: 'kube-proxy' } } },
      'k8s.daemonset:kube-system/kube-proxy',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { daemonset: { name: 'kube-proxy' } } },
      undefined,
    ],
    [
      'no daemonset name',
      { orchestrator: cluster, kubernetes: { namespace: 'kube-system' } },
      undefined,
    ],
  ],
  'k8s.job': [
    [
      'cluster, namespace and name',
      { orchestrator: cluster, kubernetes: { namespace: 'default', job: { name: 'backup-1' } } },
      'k8s.job:kind/default/backup-1',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'default', job: { name: 'backup-1' } } },
      'k8s.job:default/backup-1',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { job: { name: 'backup-1' } } },
      undefined,
    ],
    ['no job name', { orchestrator: cluster, kubernetes: { namespace: 'default' } }, undefined],
  ],
  'k8s.cronjob': [
    [
      'cluster, namespace and name',
      { orchestrator: cluster, kubernetes: { namespace: 'default', cronjob: { name: 'backup' } } },
      'k8s.cronjob:kind/default/backup',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'default', cronjob: { name: 'backup' } } },
      'k8s.cronjob:default/backup',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { cronjob: { name: 'backup' } } },
      undefined,
    ],
    ['no cronjob name', { orchestrator: cluster, kubernetes: { namespace: 'default' } }, undefined],
  ],
  'k8s.pod': [
    [
      'uid',
      {
        orchestrator: cluster,
        kubernetes: { namespace: 'default', pod: { uid: '5f1c0e2a-uid', name: 'api-7d9f-x2' } },
      },
      'k8s.pod:5f1c0e2a-uid',
    ],
    [
      'no uid',
      { orchestrator: cluster, kubernetes: { namespace: 'default', pod: { name: 'api-7d9f-x2' } } },
      undefined,
    ],
  ],
  'k8s.service': [
    [
      'cluster, namespace and name',
      { orchestrator: cluster, kubernetes: { namespace: 'default', service: { name: 'api' } } },
      'k8s.service:kind/default/api',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'default', service: { name: 'api' } } },
      'k8s.service:default/api',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { service: { name: 'api' } } },
      undefined,
    ],
    ['no service name', { orchestrator: cluster, kubernetes: { namespace: 'default' } }, undefined],
  ],
  'k8s.persistentvolumeclaim': [
    [
      'cluster, namespace and name',
      {
        orchestrator: cluster,
        kubernetes: { namespace: 'default', persistentvolumeclaim: { name: 'data-db-0' } },
      },
      'k8s.persistentvolumeclaim:kind/default/data-db-0',
    ],
    [
      'namespace and name without a cluster name',
      { kubernetes: { namespace: 'default', persistentvolumeclaim: { name: 'data-db-0' } } },
      'k8s.persistentvolumeclaim:default/data-db-0',
    ],
    [
      'no namespace',
      { orchestrator: cluster, kubernetes: { persistentvolumeclaim: { name: 'data-db-0' } } },
      undefined,
    ],
    ['no claim name', { orchestrator: cluster, kubernetes: { namespace: 'default' } }, undefined],
  ],
};

describe('Kubernetes entity identity', () => {
  it('has id cases for every registered Kubernetes type', () => {
    expect(Object.keys(ID_CASES).sort()).toEqual(
      KUBERNETES_DEFINITIONS.map(({ type }) => type).sort()
    );
  });

  describe.each(KUBERNETES_DEFINITIONS.map((definition) => [definition.type, definition] as const))(
    '%s',
    (type, definition) => {
      it('compiles the ES|QL entity id evaluation', () => {
        expect(euid.esql.getEuidEvaluation(definition, 'entity.id')).toMatchSnapshot();
      });

      it('compiles the ES|QL identity presence predicate', () => {
        expect(euid.esql.getEuidDocumentsContainsIdFilter(definition)).toMatchSnapshot();
      });

      it.each(ID_CASES[type] ?? [])('from %s', (_description, doc, id) => {
        expect(euid.getEuidFromObject(definition, doc)).toBe(id);
      });
    }
  );
});
