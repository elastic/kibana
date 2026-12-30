/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { stringify } from 'yaml';
import { createFailError } from '@kbn/dev-cli-errors';
import { NAMESPACES, PORTS } from '../../config/constants';
import { getManagedOtlpUrl } from '../../config/settings';
import { assetPath } from '../kubernetes/manifests';
import { PortForward } from '../kubernetes/port_forward';
import { exec } from '../shell/exec';
import {
  ensureClusterInternalCas,
  ensureNamespace,
  ensureNodeZone,
  ensureRegistrySecret,
} from './cluster_prerequisites';
import type { CollectorImage } from './collector_image';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

const RELEASE_NAME = 'motel-ingest-collector';
const SERVICE_NAME = 'motel-ingest-collector';
/** The chart deploys one Deployment per availability zone; one zone is plenty locally. */
const ZONE = { logical: 'local1-a', physical: 'l1a' };
export const INGEST_DEPLOYMENT_NAME = `${RELEASE_NAME}-${ZONE.logical}`;
const CHART_DIR = 'ingest_chart';
const GENERATED_VALUES_FILE = 'ingest_values.generated.yaml';

/** The background port-forward that makes the ingest collector reachable on localhost. */
export const createIngestPortForward = ({ settings, kubectl, state, log }: PlatformContext) =>
  new PortForward(
    {
      context: kubectl.context,
      namespace: NAMESPACES.ingestCollector,
      service: SERVICE_NAME,
      localPort: settings.ingestPort,
      remotePort: PORTS.ingestService,
    },
    state,
    log
  );

/**
 * The ingest collector: the public front door that every managed source posts to. It is
 * deployed from hosted-otel-collector's own Helm chart with the overrides documented in
 * `assets/helm/ingest_values.yaml`, so requests go through the real middleware chain.
 */
export const createIngestCollector = (
  context: PlatformContext,
  image: CollectorImage
): PlatformComponent => {
  const { settings, targetId, kubectl, state, log } = context;
  const namespace = NAMESPACES.ingestCollector;
  const portForward = createIngestPortForward(context);

  /** Extracts the chart at the image's commit and renders it to manifests. */
  const renderChart = async (): Promise<string> => {
    const chartRoot = state.resetDir(CHART_DIR);
    const archive = Path.join(chartRoot, 'helm.tar');
    await exec('git', ['archive', '--format=tar', '-o', archive, image.commit, 'helm'], {
      cwd: settings.repos.collector,
    });
    await exec('tar', ['-xf', archive, '-C', chartRoot]);

    const chartDir = Path.join(chartRoot, 'helm', 'ingest');
    // The chart depends on the repository's local `common` chart.
    await exec('helm', ['dependency', 'build'], { cwd: chartDir });

    // Values that depend on this machine; everything static lives in the documented overlay.
    const generatedValues = state.write(
      GENERATED_VALUES_FILE,
      stringify({ image: { tag: image.tag }, zones: JSON.stringify([ZONE]) })
    );

    return exec(
      'helm',
      [
        'template',
        RELEASE_NAME,
        '.',
        '--namespace',
        namespace,
        '--values',
        assetPath('helm', 'ingest_values.yaml'),
        '--values',
        generatedValues,
      ],
      { cwd: chartDir }
    );
  };

  return {
    name: 'ingest collector',

    async ensure() {
      log.debug(`Rendering the ingest chart at ${image.commit}`);
      const manifests = await renderChart();

      await ensureNamespace(kubectl, namespace);
      await ensureNodeZone(kubectl, ZONE.logical);
      await ensureRegistrySecret(kubectl, targetId, namespace);
      await ensureClusterInternalCas(kubectl, namespace);
      await kubectl.apply(manifests);

      try {
        await kubectl.waitForRollout(INGEST_DEPLOYMENT_NAME, namespace);
      } catch (error) {
        const logs = await kubectl.logs(INGEST_DEPLOYMENT_NAME, namespace);
        throw createFailError(
          `The ingest collector (${image.reference}) did not become ready.\n` +
            `If the image cannot be pulled, CI has not published one for that commit: pass ` +
            `--collector-image-tag git-<published commit>.\n${logs}`
        );
      }

      // A forward is bound to one pod, so it has to be recreated after every rollout.
      await portForward.restart();
    },

    async check(): Promise<CheckResult> {
      const label = 'Ingest collector (hosted-otel-collector, real chart)';
      const deployment = await kubectl.get({
        kind: 'deployment',
        name: INGEST_DEPLOYMENT_NAME,
        namespace,
      });
      if (!deployment || Number(deployment.status?.readyReplicas ?? 0) === 0) {
        return { state: 'missing', label, fix: 'run `setup`' };
      }
      if (!(await portForward.isRunning())) {
        return {
          state: 'warning',
          label,
          detail: `deployed, but nothing forwards localhost:${settings.ingestPort} to it`,
          fix: 'run `setup`',
        };
      }
      return {
        state: 'ok',
        label,
        detail: `${getManagedOtlpUrl(settings)} -> ${namespace}/${SERVICE_NAME}:${
          PORTS.ingestService
        } (${readImageTag(deployment.spec)})`,
      };
    },

    async remove() {
      await portForward.stop();
      await kubectl.delete({ kind: 'namespace', name: namespace });
    },
  };
};

const readImageTag = (spec: unknown): string => {
  const image = (spec as DeploymentSpec | undefined)?.template?.spec?.containers?.[0]?.image;
  return image?.split(':').pop() ?? 'unknown image';
};

interface DeploymentSpec {
  template?: { spec?: { containers?: Array<{ image?: string }> } };
}
