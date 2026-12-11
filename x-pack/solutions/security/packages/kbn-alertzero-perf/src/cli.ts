/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdir, writeFile } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import { RunWithCommands } from '@kbn/dev-cli-runner';
import { createFlagError } from '@kbn/dev-cli-errors';
import { KbnClient } from '@kbn/kbn-client';
import { isLocalUrl, resolveTargetAuth, withAuth } from './auth';
import { CloudProjectsClient } from './cloud_projects';
import {
  DEFAULTS,
  ENV,
  optionalEnv,
  readExistingTarget,
  readResultsStore,
  requireEnv,
} from './config';
import {
  DEFAULT_GENEVE_CHART,
  assertFinishWithin,
  cancelGeneve,
  createGeneveApiKey,
  parseObcLabels,
  renderGeneveSpec,
  startGeneve,
  storeGeneveApiKey,
} from './geneve';
import {
  DEFAULT_WORKER_IDS,
  createMockLlmConnector,
  enableAlertZeroSettings,
  enableDetectionRules,
  enableWorkers,
  pinModelTiers,
  waitForKibana,
} from './kibana_setup';
import type { LlmMode, RunManifest } from './manifest';
import { LLM_MODES, createRunId, getManifestPath, readManifest, writeManifest } from './manifest';
import { buildRunLabels, collectMetrics, toNdjson, writeToResultsStore } from './collect/collect';
import { buildMetricQueries } from './collect/queries';

const RUN_SCRIPT = 'node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs';

interface Context {
  stateDir: string;
  cloud: () => CloudProjectsClient;
}

const isLlmMode = (value: string): value is LlmMode =>
  (LLM_MODES as readonly string[]).includes(value);

/** An absent `--workers` flag reads as an empty list, which means every Worker. */
const readWorkerIds = (flags: string[] = []): readonly string[] => {
  const ids = flags.flatMap((value) => value.split(',')).filter(Boolean);
  return ids.length > 0 ? ids : DEFAULT_WORKER_IDS;
};

const readGeneveOptions = (finishWithinFlag: string | undefined) => {
  const finishWithin = finishWithinFlag ?? DEFAULTS.finishWithin;
  assertFinishWithin(finishWithin);
  return {
    secret: requireEnv(ENV.geneveSecret),
    labels: parseObcLabels(optionalEnv(ENV.obcLabels) ?? DEFAULTS.obcLabels),
    remote: optionalEnv(ENV.obcRemote) ?? DEFAULTS.obcRemote,
    finishWithin,
  };
};

const loadManifest = async (stateDir: string, runId: string | undefined): Promise<RunManifest> => {
  if (!runId) throw createFlagError('--run-id is required');
  return readManifest(stateDir, runId);
};

export const runCli = (): Promise<void> =>
  new RunWithCommands<Context>({
    description: 'Provision, load and measure an AlertZero QA serverless project',
    globalFlags: {
      string: ['state-dir'],
      help: `
        --state-dir        where run manifests and results are kept, defaults to ${DEFAULTS.stateDir}
      `,
    },
    extendContext: ({ flagsReader, log }) => ({
      stateDir: resolve(flagsReader.string('state-dir') ?? DEFAULTS.stateDir),
      cloud: () =>
        new CloudProjectsClient({
          apiUrl: optionalEnv(ENV.cloudApiUrl) ?? DEFAULTS.cloudApiUrl,
          apiKey: requireEnv(ENV.cloudApiKey),
          log,
        }),
    }),
  })
    .command({
      name: 'up',
      description: 'Create a project, enable AlertZero and its Workers, and start Geneve',
      flags: {
        string: [
          'run-id',
          'llm',
          'kibana-image',
          'workers',
          'triggers-per-second',
          'finish-within',
          'geneve-chart',
          'kibana-url',
          'es-url',
        ],
        boolean: ['skip-load'],
        help: `
          --run-id               run id, defaults to az-perf-<timestamp>
          --llm                  mock or eis, defaults to mock
          --kibana-image         Kibana docker image override, e.g. a PR build
          --workers              comma separated Worker ids, defaults to every Worker serverless can run
          --triggers-per-second  Geneve rule trigger rate, defaults to ${DEFAULTS.triggersPerSecond}
          --finish-within        how long Geneve keeps generating, defaults to ${DEFAULTS.finishWithin}
          --geneve-chart         Geneve chart reference, defaults to ${DEFAULT_GENEVE_CHART}
          --skip-load            set the project up without starting Geneve
          --kibana-url, --es-url set up this existing stack instead of creating a project; it is
                                 authenticated with ${ENV.targetApiKey}, or with
                                 ${ENV.targetUsername} and ${ENV.targetPassword}
        `,
      },
      run: async ({ log, flagsReader, stateDir, cloud: getCloud }) => {
        const llm = flagsReader.string('llm') ?? 'mock';
        if (!isLlmMode(llm)) throw createFlagError(`--llm must be one of ${LLM_MODES.join(', ')}`);
        const workerIds = readWorkerIds(flagsReader.arrayOfStrings('workers'));
        const triggersPerSecond =
          flagsReader.number('triggers-per-second') ?? DEFAULTS.triggersPerSecond;
        const mockLlm =
          llm === 'mock'
            ? { url: requireEnv(ENV.mockLlmUrl), apiKey: requireEnv(ENV.mockLlmApiKey) }
            : undefined;
        const geneve = flagsReader.boolean('skip-load')
          ? undefined
          : readGeneveOptions(flagsReader.string('finish-within'));
        const kibanaImage = flagsReader.string('kibana-image');
        const target = readExistingTarget(
          flagsReader.string('kibana-url'),
          flagsReader.string('es-url')
        );
        if (target && kibanaImage) {
          throw createFlagError('--kibana-image only applies to projects the runner creates');
        }
        if (target && geneve && isLocalUrl(target.esUrl)) {
          throw createFlagError('Geneve cannot reach a local stack, use --skip-load');
        }

        const runId = flagsReader.string('run-id') ?? createRunId();
        const createdAt = new Date().toISOString();
        let project: RunManifest['project'];
        if (target) {
          project = target;
        } else {
          const cloud = getCloud();
          const created = await cloud.create({ name: runId, region: DEFAULTS.region, kibanaImage });
          project = { kind: 'cloud', ...created, kibanaImage };
        }
        const manifest: RunManifest = {
          runId,
          createdAt,
          project,
          llm: { mode: llm },
          workers: [...workerIds],
        };
        const manifestPath = await writeManifest(stateDir, manifest);
        log.info(`Run ${runId} recorded in ${manifestPath}`);

        if (project.kind === 'cloud') await getCloud().waitForInitialized(project.id);
        const kbnClient = new KbnClient({ log, url: project.kibanaUrl });
        await waitForKibana({ kbn: kbnClient, log });
        const auth = await resolveTargetAuth({ project, getCloud, log });
        const kbn = withAuth(kbnClient, auth.kibana);

        await enableAlertZeroSettings(kbn, log);
        if (mockLlm) {
          const connectorId = await createMockLlmConnector({ kbn, log, ...mockLlm });
          await pinModelTiers({ kbn, log, connectorId });
          manifest.llm.connectorId = connectorId;
        }
        await enableDetectionRules({ kbn, log });
        await enableWorkers({ kbn, log, workerIds });
        await writeManifest(stateDir, manifest);

        if (geneve) {
          const { secret, labels, remote, finishWithin } = geneve;
          const apiKey = await createGeneveApiKey({ esUrl: project.esUrl, auth: auth.es, runId });
          const apiKeySecret = await storeGeneveApiKey({
            apiKey,
            secret,
            gcpProject: optionalEnv(ENV.gcpProject) ?? DEFAULTS.gcpProject,
          });
          const spec = renderGeneveSpec({
            chart: flagsReader.string('geneve-chart') ?? DEFAULT_GENEVE_CHART,
            labels,
            triggersPerSecond,
            esUrl: project.esUrl,
            kibanaUrl: project.kibanaUrl,
            apiKeySecret,
            finishWithin,
          });
          const startedAt = new Date().toISOString();
          const executionId = await startGeneve({
            remote,
            specPath: join(dirname(manifestPath), 'geneve.yaml'),
            spec,
            log,
          });
          manifest.load = {
            startedAt,
            triggersPerSecond,
            finishWithin,
            apiKeySecret,
            obcRemote: remote,
            executionId,
          };
          await writeManifest(stateDir, manifest);
        }

        log.success(`Run ${runId} is set up on ${project.kibanaUrl}`);
        log.info(`Collect with: ${RUN_SCRIPT} collect --run-id ${runId}`);
      },
    })
    .command({
      name: 'collect',
      description: 'Query the run metrics from the project and store them',
      flags: {
        string: ['run-id', 'to'],
        help: `
          --run-id           run to collect
          --to               end of the window as a UTC ISO timestamp, defaults to now
        `,
      },
      run: async ({ log, flagsReader, stateDir, cloud: getCloud }) => {
        const manifest = await loadManifest(stateDir, flagsReader.string('run-id'));
        const auth = await resolveTargetAuth({ project: manifest.project, getCloud, log });
        const collectedAt = new Date().toISOString();
        const window = {
          from: manifest.load?.startedAt ?? manifest.createdAt,
          to: flagsReader.string('to') ?? collectedAt,
        };
        const docs = await collectMetrics({
          esUrl: manifest.project.esUrl,
          auth: auth.es,
          queries: buildMetricQueries(window),
          labels: buildRunLabels(manifest, window, collectedAt),
          log,
        });

        const resultsPath = join(
          dirname(getManifestPath(stateDir, manifest.runId)),
          `results-${collectedAt.replace(/[:.]/g, '-')}.ndjson`
        );
        await mkdir(dirname(resultsPath), { recursive: true });
        await writeFile(resultsPath, toNdjson(docs));
        log.info(`Wrote ${docs.length} result rows to ${resultsPath}`);

        const resultsStore = readResultsStore();
        if (resultsStore) {
          await writeToResultsStore(resultsStore, docs);
          log.info(`Indexed ${docs.length} result rows into ${resultsStore.index}`);
        } else {
          log.warning(`${ENV.resultsUrl} is not set, results were only written locally`);
        }
        await writeManifest(stateDir, { ...manifest, collectedAt });
      },
    })
    .command({
      name: 'down',
      description:
        'Cancel the Geneve execution and delete the run project, if the runner created it',
      flags: {
        string: ['run-id'],
        help: `
          --run-id           run to tear down
        `,
      },
      run: async ({ log, flagsReader, stateDir, cloud: getCloud }) => {
        const manifest = await loadManifest(stateDir, flagsReader.string('run-id'));
        if (manifest.load) {
          const { obcRemote: remote, executionId } = manifest.load;
          try {
            await cancelGeneve({ remote, executionId, log });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            log.warning(`Cancelling Geneve execution ${executionId} failed: ${message}`);
          }
        }
        if (manifest.project.kind === 'cloud') {
          await getCloud().delete(manifest.project.id);
        } else {
          log.info(`Leaving ${manifest.project.kibanaUrl} running, the runner did not create it`);
        }
        await writeManifest(stateDir, { ...manifest, deletedAt: new Date().toISOString() });
      },
    })
    .execute();
