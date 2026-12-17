/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomBytes } from 'crypto';
import { existsSync } from 'fs';
import { mkdir, writeFile } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import execa from 'execa';
import { RunWithCommands } from '@kbn/dev-cli-runner';
import type { FlagsReader } from '@kbn/dev-cli-runner';
import { createFlagError } from '@kbn/dev-cli-errors';
import { KbnClient } from '@kbn/kbn-client';
import type { ToolingLog } from '@kbn/tooling-log';
import type { AuthHeaders, KibanaRequester, TargetAuth } from './auth';
import { isLocalUrl, resolveTargetAuth, withAuth } from './auth';
import { CloudProjectsClient } from './cloud_projects';
import {
  DEFAULTS,
  ENV,
  getDefaultMockLlmServiceAccount,
  optionalEnv,
  readExistingTarget,
  readResultsStore,
  requireEnv,
} from './config';
import { addSecretVersion, destroySecretVersion } from './gcp_secrets';
import {
  DEFAULT_GENEVE_CHART,
  assertFinishWithin,
  assertTriggersPerSecond,
  cancelGeneve,
  createGeneveApiKey,
  getGeneveKeyExpiration,
  invalidateGeneveApiKeys,
  parseObcLabels,
  renderGeneveSpec,
  startGeneve,
} from './geneve';
import type { MockLlmLatency } from './mock_llm_service';
import { deleteMockLlm, deployMockLlm, getMockLlmServiceName } from './mock_llm_service';
import {
  DEFAULT_WORKER_IDS,
  createMockLlmConnector,
  createMockLlmInferenceEndpoint,
  enableAlertZeroSettings,
  enableDetectionRules,
  enableWorkers,
  pinModelTiers,
  unpinMockModelTiers,
  waitForKibana,
} from './kibana_setup';
import { buildRunLabels, collectMetrics, toNdjson, writeToResultsStore } from './collect/collect';
import { enrichDocsWithEstimatedCost } from './collect/estimate_cost';
import { fetchPriceCatalog } from './collect/price_catalog';
import { buildMetricQueries } from './collect/queries';
import { withCanonicalWorkflowIds } from './collect/workflow_id_map';
import { parseDrainMs, sleepDrain } from './drain';
import type { LlmMode, MockRoute, RunManifest } from './manifest';
import {
  LLM_MODES,
  MOCK_ROUTES,
  createRunId,
  getManifestPath,
  isRunId,
  readManifest,
  writeManifest,
} from './manifest';

const RUN_SCRIPT = 'node x-pack/solutions/security/packages/kbn-alertzero-perf/scripts/run.cjs';

interface Context {
  stateDir: string;
  cloud: () => CloudProjectsClient;
}

const isLlmMode = (value: string): value is LlmMode =>
  (LLM_MODES as readonly string[]).includes(value);

const isMockRoute = (value: string): value is MockRoute =>
  (MOCK_ROUTES as readonly string[]).includes(value);

const readMockRoute = (flagsReader: FlagsReader): MockRoute => {
  const route = flagsReader.string('mock-route') ?? 'inference';
  if (!isMockRoute(route)) {
    throw createFlagError(`--mock-route must be one of ${MOCK_ROUTES.join(', ')}`);
  }
  return route;
};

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

/**
 * Creates Geneve's API key and starts Geneve. The key's secret version goes into the manifest
 * before obc runs, so `down` can destroy it even if obc fails. Returns the load to record.
 */
const startLoad = async ({
  geneve: { secret, labels, remote, finishWithin },
  chart,
  triggersPerSecond,
  manifest,
  stateDir,
  esAuth,
  log,
}: {
  geneve: ReturnType<typeof readGeneveOptions>;
  chart: string;
  triggersPerSecond: number;
  manifest: RunManifest;
  stateDir: string;
  esAuth: AuthHeaders;
  log: ToolingLog;
}): Promise<NonNullable<RunManifest['load']>> => {
  const { project, runId } = manifest;
  const apiKey = await createGeneveApiKey({
    esUrl: project.esUrl,
    auth: esAuth,
    runId,
    expiration: getGeneveKeyExpiration(finishWithin),
  });
  const apiKeySecret = await addSecretVersion({
    secret,
    gcpProject: optionalEnv(ENV.gcpProject) ?? DEFAULTS.gcpProject,
    value: apiKey,
  });
  const load = {
    startedAt: new Date().toISOString(),
    triggersPerSecond,
    finishWithin,
    apiKeySecret,
    obcRemote: remote,
  };
  const manifestPath = await writeManifest(stateDir, { ...manifest, load });
  const spec = renderGeneveSpec({
    chart,
    labels,
    triggersPerSecond,
    esUrl: project.esUrl,
    kibanaUrl: project.kibanaUrl,
    apiKeySecret,
    finishWithin,
  });
  const executionId = await startGeneve({
    remote,
    specPath: join(dirname(manifestPath), 'geneve.yaml'),
    spec,
    log,
  });
  return { ...load, executionId };
};

interface MockLlmEndpoint {
  url: string;
  apiKey: string;
}

type MockLlmService = NonNullable<RunManifest['llm']['mockService']>;

interface MockLlmServicePlan {
  name: string;
  gcpProject: string;
  region: string;
  image: string;
  serviceAccount: string;
  secret: string;
  latency: MockLlmLatency;
  seed: number;
}

/** Records the runner commit so collect rows stay comparable after the project is deleted. */
const readRunnerCommit = async (): Promise<string | undefined> => {
  try {
    const { stdout } = await execa('git', ['rev-parse', 'HEAD']);
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
};

/** A mock at `ALERTZERO_PERF_MOCK_LLM_URL` is used as is; without one, `up` deploys one. */
const readMockLlmPlan = (
  flagsReader: FlagsReader,
  runId: string
): MockLlmEndpoint | MockLlmServicePlan => {
  const url = optionalEnv(ENV.mockLlmUrl);
  if (url) return { url, apiKey: requireEnv(ENV.mockLlmApiKey) };

  const p50Ms = flagsReader.number('mock-latency-p50') ?? DEFAULTS.mockLatencyP50Ms;
  const p95Ms =
    flagsReader.number('mock-latency-p95') ?? Math.max(p50Ms, DEFAULTS.mockLatencyP95Ms);
  if (p50Ms < 0 || p95Ms < p50Ms) {
    throw createFlagError(
      'mock latencies must satisfy 0 <= --mock-latency-p50 <= --mock-latency-p95'
    );
  }
  const seed = flagsReader.number('mock-seed') ?? 0;
  if (!Number.isInteger(seed) || seed < 0) {
    throw createFlagError('--mock-seed must be a non-negative integer');
  }
  const gcpProject = optionalEnv(ENV.gcpProject) ?? DEFAULTS.gcpProject;
  return {
    name: getMockLlmServiceName(runId),
    gcpProject,
    region: DEFAULTS.mockLlmRegion,
    image: requireEnv(ENV.mockLlmImage),
    serviceAccount:
      optionalEnv(ENV.mockLlmServiceAccount) ?? getDefaultMockLlmServiceAccount(gcpProject),
    secret: optionalEnv(ENV.mockLlmSecret) ?? DEFAULTS.mockLlmSecret,
    latency: { p50Ms, p95Ms },
    seed,
  };
};

/** Creates the inference endpoint or connector for the mock and pins the model tiers to it. */
const routeModelTiersToMock = async ({
  route,
  mockLlm,
  kbn,
  esUrl,
  auth,
  log,
}: {
  route: MockRoute;
  mockLlm: MockLlmEndpoint;
  kbn: KibanaRequester;
  esUrl: string;
  auth: TargetAuth;
  log: ToolingLog;
}): Promise<Pick<RunManifest['llm'], 'connectorId' | 'inferenceEndpointId'>> => {
  if (route === 'connector') {
    const connectorId = await createMockLlmConnector({ kbn, log, ...mockLlm });
    await pinModelTiers({ kbn, log, modelId: connectorId });
    return { connectorId };
  }
  const inferenceEndpointId = await createMockLlmInferenceEndpoint({
    esUrl,
    auth: auth.es,
    log,
    ...mockLlm,
  });
  await pinModelTiers({ kbn, log, modelId: inferenceEndpointId });
  return { inferenceEndpointId };
};

/**
 * Deploys the run's own mock with a fresh API key. The manifest records the service before the
 * deploy starts, so `down` removes it and its key whatever fails afterwards.
 */
const startMockLlmService = async ({
  plan,
  manifest,
  stateDir,
  log,
}: {
  plan: MockLlmServicePlan;
  manifest: RunManifest;
  stateDir: string;
  log: ToolingLog;
}): Promise<{ endpoint: MockLlmEndpoint; mockService: MockLlmService }> => {
  const { name, gcpProject, region, image, serviceAccount, secret, latency, seed } = plan;
  const apiKey = randomBytes(32).toString('base64url');
  const apiKeySecretVersion = await addSecretVersion({ secret, gcpProject, value: apiKey });
  const service: MockLlmService = {
    name,
    gcpProject,
    region,
    image,
    apiKeySecretVersion,
    latencyP50Ms: latency.p50Ms,
    latencyP95Ms: latency.p95Ms,
    seed,
  };
  await writeManifest(stateDir, { ...manifest, llm: { ...manifest.llm, mockService: service } });

  const labels = {
    ...parseObcLabels(optionalEnv(ENV.obcLabels) ?? DEFAULTS.obcLabels),
    alertzero_perf_run: manifest.runId,
  };
  const url = await deployMockLlm(
    {
      name,
      gcpProject,
      region,
      image,
      serviceAccount,
      apiKeySecretVersion,
      labels,
      latency,
      seed,
    },
    log
  );
  return {
    endpoint: { url: new URL('/v1/chat/completions', url).toString(), apiKey },
    mockService: { ...service, url },
  };
};

const resolveMockLlm = async ({
  plan,
  ...rest
}: {
  plan: MockLlmEndpoint | MockLlmServicePlan;
  manifest: RunManifest;
  stateDir: string;
  log: ToolingLog;
}): Promise<{ endpoint: MockLlmEndpoint; mockService?: MockLlmService }> =>
  'image' in plan ? startMockLlmService({ plan, ...rest }) : { endpoint: plan };

/** Teardown keeps going past a failed step, so one leftover does not strand the others. */
const attempt = async (log: ToolingLog, step: string, run: () => Promise<void>): Promise<void> => {
  try {
    await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.warning(`${step} failed: ${message}`);
  }
};

const readTarget = (
  flagsReader: FlagsReader,
  { kibanaImage, withLoad }: { kibanaImage: string | undefined; withLoad: boolean }
) => {
  const target = readExistingTarget(flagsReader.string('kibana-url'), flagsReader.string('es-url'));
  if (target && kibanaImage) {
    throw createFlagError('--kibana-image only applies to projects the runner creates');
  }
  if (target && withLoad && isLocalUrl(target.esUrl)) {
    throw createFlagError('Geneve cannot reach a local stack, use --skip-load');
  }
  return target;
};

/** A run id names the only record of a run's resources, so an earlier run must be torn down first. */
const assertRunIdIsFree = async (stateDir: string, runId: string): Promise<void> => {
  const path = getManifestPath(stateDir, runId);
  if (!existsSync(path)) return;
  const { deletedAt } = await readManifest(stateDir, runId);
  if (!deletedAt) {
    throw createFlagError(
      `Run ${runId} already exists (${path}); tear it down with down, or pick another --run-id`
    );
  }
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
          'mock-latency-p50',
          'mock-latency-p95',
          'mock-seed',
          'mock-route',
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
          --mock-latency-p50     median latency of the deployed mock LLM in ms, defaults to ${DEFAULTS.mockLatencyP50Ms}
          --mock-latency-p95     95th percentile latency of the deployed mock LLM in ms, defaults to ${DEFAULTS.mockLatencyP95Ms}
          --mock-seed            seed for the deployed mock LLM answers and delays, defaults to 0
          --mock-route           how Kibana reaches the mock LLM: inference (an Elasticsearch
                                 inference endpoint, the way EIS is reached) or connector (a
                                 deprecated .gen-ai connector, Kibana only), defaults to inference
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
        assertTriggersPerSecond(triggersPerSecond);
        const runId = flagsReader.string('run-id') ?? createRunId();
        if (!isRunId(runId)) {
          throw createFlagError(
            '--run-id must be at most 40 lowercase letters, digits and hyphens, starting and ending with a letter or digit'
          );
        }
        await assertRunIdIsFree(stateDir, runId);
        const mockLlmPlan = llm === 'mock' ? readMockLlmPlan(flagsReader, runId) : undefined;
        const mockRoute = readMockRoute(flagsReader);
        const geneve = flagsReader.boolean('skip-load')
          ? undefined
          : readGeneveOptions(flagsReader.string('finish-within'));
        const kibanaImage = flagsReader.string('kibana-image');
        const target = readTarget(flagsReader, { kibanaImage, withLoad: Boolean(geneve) });
        const runnerCommit = await readRunnerCommit();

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
          llm: { mode: llm, ...(mockLlmPlan ? { mockRoute } : {}) },
          workers: [...workerIds],
          ...(runnerCommit ? { runnerCommit } : {}),
        };
        const manifestPath = await writeManifest(stateDir, manifest);
        log.info(`Run ${runId} recorded in ${manifestPath}`);

        const mock = mockLlmPlan
          ? await resolveMockLlm({ plan: mockLlmPlan, manifest, stateDir, log })
          : undefined;
        if (mock?.mockService) {
          manifest.llm.mockService = mock.mockService;
          await writeManifest(stateDir, manifest);
        }
        const mockLlm = mock?.endpoint;
        if (project.kind === 'cloud') await getCloud().waitForInitialized(project.id);
        const kbnClient = new KbnClient({ log, url: project.kibanaUrl });
        await waitForKibana({ kbn: kbnClient, log });
        const auth = await resolveTargetAuth({ project, getCloud, log });
        const kbn = withAuth(kbnClient, auth.kibana);

        await enableAlertZeroSettings(kbn, log);
        if (mockLlm) {
          Object.assign(
            manifest.llm,
            await routeModelTiersToMock({
              route: mockRoute,
              mockLlm,
              kbn,
              esUrl: project.esUrl,
              auth,
              log,
            })
          );
        } else if (project.kind === 'existing') {
          await unpinMockModelTiers({ kbn, log });
        }
        await enableDetectionRules({ kbn, log });
        await enableWorkers({ kbn, log, workerIds });
        await writeManifest(stateDir, manifest);

        if (geneve) {
          const load = await startLoad({
            geneve,
            chart: flagsReader.string('geneve-chart') ?? DEFAULT_GENEVE_CHART,
            triggersPerSecond,
            manifest,
            stateDir,
            esAuth: auth.es,
            log,
          });
          manifest.load = load;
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
        string: ['run-id', 'to', 'drain'],
        help: `
          --run-id           run to collect
          --to               end of the window as a UTC ISO timestamp, defaults to now
          --drain            wait this long before querying (e.g. 5m) so in-flight Worker
                             batches can finish after Geneve stops
        `,
      },
      run: async ({ log, flagsReader, stateDir, cloud: getCloud }) => {
        const manifest = await loadManifest(stateDir, flagsReader.string('run-id'));
        const drain = flagsReader.string('drain');
        if (drain) {
          const ms = parseDrainMs(drain);
          log.info(`Draining ${drain} (${ms}ms) before collect`);
          await sleepDrain(drain);
        }
        const auth = await resolveTargetAuth({ project: manifest.project, getCloud, log });
        const collectedAt = new Date().toISOString();
        const window = {
          from: manifest.load?.startedAt ?? manifest.createdAt,
          to: flagsReader.string('to') ?? collectedAt,
        };
        const labels = buildRunLabels(manifest, window, collectedAt);
        const collected = withCanonicalWorkflowIds(
          await collectMetrics({
            esUrl: manifest.project.esUrl,
            auth: auth.es,
            queries: buildMetricQueries(window),
            labels,
            log,
          })
        );
        const catalog = await fetchPriceCatalog();
        log.info(
          `Price catalog: ${catalog.prices.size} chat models (fetched ${catalog.fetchedAt})`
        );
        const docs = enrichDocsWithEstimatedCost({
          docs: collected,
          labels,
          catalog,
          llmMode: manifest.llm.mode,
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
          await writeToResultsStore(resultsStore, docs, log);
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
        'Stop Geneve and the mock LLM, destroy their API keys, and delete the run project, if the runner created it',
      flags: {
        string: ['run-id'],
        help: `
          --run-id           run to tear down
        `,
      },
      run: async ({ log, flagsReader, stateDir, cloud: getCloud }) => {
        const manifest = await loadManifest(stateDir, flagsReader.string('run-id'));
        if (manifest.deletedAt) {
          log.info(`Run ${manifest.runId} was already torn down at ${manifest.deletedAt}`);
          return;
        }
        const { load, project } = manifest;
        if (load) {
          const { obcRemote: remote, executionId, apiKeySecret } = load;
          if (executionId) {
            await attempt(log, `Cancelling Geneve execution ${executionId}`, () =>
              cancelGeneve({ remote, executionId, log })
            );
          }
          await attempt(log, 'Destroying the Geneve API key secret version', () =>
            destroySecretVersion(apiKeySecret)
          );
          // A project the runner created takes its keys with it when it is deleted.
          if (project.kind === 'existing') {
            await attempt(log, 'Invalidating the Geneve API key', async () => {
              const auth = await resolveTargetAuth({ project, getCloud, log });
              await invalidateGeneveApiKeys({
                esUrl: project.esUrl,
                auth: auth.es,
                runId: manifest.runId,
                log,
              });
            });
          }
        }
        const { mockService } = manifest.llm;
        if (mockService) {
          await attempt(log, `Deleting Cloud Run service ${mockService.name}`, () =>
            deleteMockLlm(mockService, log)
          );
          await attempt(log, 'Destroying the mock LLM API key', () =>
            destroySecretVersion(mockService.apiKeySecretVersion)
          );
        }
        if (project.kind === 'cloud') {
          await getCloud().delete(project.id);
        } else {
          log.info(`Leaving ${project.kibanaUrl} running, the runner did not create it`);
        }
        await writeManifest(stateDir, { ...manifest, deletedAt: new Date().toISOString() });
      },
    })
    .execute();
