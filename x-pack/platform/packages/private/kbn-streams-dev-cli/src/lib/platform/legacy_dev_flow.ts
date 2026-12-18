/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NAMESPACES } from '../../config/constants';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

/**
 * Removes what `streams_full_dev.sh`, the shell script this package replaces, deployed under
 * names the CLI no longer uses. Without it a cluster set up by the script would keep two
 * ingest collectors behind one Service. It is a no-op on a cluster the script never touched.
 */
export const createLegacyDevFlowCleanup = ({
  kubectl,
  log,
}: PlatformContext): PlatformComponent => {
  const ingest = NAMESPACES.ingestCollector;
  const index = NAMESPACES.indexCollector;

  const legacyObjects = [
    { kind: 'deployment', name: 'motel-ingest-collector', namespace: ingest },
    { kind: 'configmap', name: 'motel-ingest-collector', namespace: ingest },
    { kind: 'certificate', name: 'motel-kafka-client', namespace: ingest },
    { kind: 'certificate', name: 'motel-config-distributor-client', namespace: ingest },
    { kind: 'configmap', name: 'motel-index-collector', namespace: index },
    { kind: 'certificate', name: 'motel-index-kafka-client', namespace: index },
  ];

  /** The script's index collector shares its name with ours but selects pods by another label. */
  const findLegacyIndexDeployment = async () => {
    const ref = { kind: 'deployment', name: 'motel-index-collector', namespace: index };
    const deployment = await kubectl.get(ref);
    const selector = (deployment?.spec?.selector as { matchLabels?: Record<string, string> })
      ?.matchLabels;
    return selector && 'app' in selector ? ref : undefined;
  };

  return {
    name: 'legacy dev flow cleanup',

    async ensure() {
      const legacyIndexDeployment = await findLegacyIndexDeployment();
      for (const ref of [
        ...legacyObjects,
        ...(legacyIndexDeployment ? [legacyIndexDeployment] : []),
      ]) {
        if (await kubectl.get(ref)) {
          log.info(`Removing ${ref.kind} ${ref.namespace}/${ref.name} left by streams_full_dev.sh`);
          await kubectl.delete(ref);
        }
      }
    },

    async check(): Promise<CheckResult> {
      const label = 'No leftovers from streams_full_dev.sh';
      const leftovers = [];
      for (const ref of legacyObjects) {
        if (await kubectl.get(ref)) {
          leftovers.push(`${ref.kind}/${ref.name}`);
        }
      }
      return leftovers.length === 0
        ? { state: 'ok', label }
        : { state: 'warning', label, detail: leftovers.join(', '), fix: 'run `setup`' };
    },
  };
};
