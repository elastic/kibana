/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Client } from '@elastic/elasticsearch';
import { asyncExitHook } from 'exit-hook';
import { createFailError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import type { ToolingLog } from '@kbn/tooling-log';
import { getConnectionConfig } from '../seed_ki_sample_data/lib/connection_config';
import type { FlowResponse, FlowSend } from './flow';
import { createMemorySmokeFlow, FlowTimeoutError } from './flow';
import { basicAuthorization, createKibanaSend } from './kibana';
import { createMemorySmokeScenario } from './scenario';

const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';
const DEFAULT_TIMEOUT_SECONDS = 180;
const REMEMBERED_VISIBLE_TIMEOUT_MS = 60_000;
const ES_REQUEST_TIMEOUT_MS = 30_000;
const INTERRUPT_SETTLE_MS = 45_000;
const INTERRUPT_CLEANUP_WAIT_MS = 120_000;
const INSTALL_RUN_TIMEOUT_MS = 90_000;
const INSTALL_RUN_APPEAR_MS = 30_000;
const RECALL_INTERVAL_MS = 3_000;
const SETTINGS_CACHE_WAIT_MS = 6_000;
const FALLBACK_USERNAME = 'elastic_serverless';
const FALLBACK_PASSWORD = 'changeme';
const SETTINGS_HEADERS = {
  'kbn-xsrf': 'context-engine-memory-smoke',
  'x-elastic-internal-origin': 'kibana',
};

interface SettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

interface ConnectorSummary {
  id: string;
  connector_type_id: string;
  config?: { provider?: string; taskType?: string };
}

interface SavedSetting {
  path: string;
  id: string;
  previous: boolean | undefined;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const scopedPath = (spaceId: string, path: string) =>
  spaceId === 'default' ? path : `/s/${encodeURIComponent(spaceId)}${path}`;

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A 4xx other than a timeout means the server refused the request, so nothing was created. */
const isDefinitiveRejection = (status: number | undefined): boolean =>
  status !== undefined && status >= 400 && status < 500 && status !== 408;

const readSetting = async (send: FlowSend, path: string, id: string): Promise<SavedSetting> => {
  const response = (await send({
    method: 'GET',
    path,
    headers: SETTINGS_HEADERS,
  })) as FlowResponse<SettingsResponse>;
  if (response.status !== 200) {
    throw new Error(`Reading ${id} failed: HTTP ${response.status}`);
  }
  return { path, id, previous: response.body.settings?.[id]?.userValue };
};

const writeSetting = async (send: FlowSend, { path, id }: SavedSetting, value: boolean | null) => {
  const response = await send({
    method: 'POST',
    path,
    headers: SETTINGS_HEADERS,
    body: { changes: { [id]: value } },
  });
  if (response.status !== 200) {
    throw new Error(`Writing ${id} failed: HTTP ${response.status}`);
  }
};

const detectKibana = async ({
  kibanaUrl,
  username,
  password,
  explicitUser,
  log,
}: {
  kibanaUrl: string;
  username: string;
  password: string;
  explicitUser: boolean;
  log: ToolingLog;
}): Promise<{ username: string; password: string; buildFlavor: string }> => {
  const probe = async (user: string, pass: string) => {
    const send = createKibanaSend({
      kibanaUrl,
      getAuthorization: () => basicAuthorization(user, pass),
    });
    return (await send({ method: 'GET', path: '/api/status', headers: {} })) as FlowResponse<{
      version?: { build_flavor?: string };
    }>;
  };

  let credentials = { username, password };
  let response: FlowResponse<{ version?: { build_flavor?: string } }>;
  try {
    response = await probe(username, password);
    if (response.status === 401 && !explicitUser) {
      credentials = { username: FALLBACK_USERNAME, password: FALLBACK_PASSWORD };
      response = await probe(credentials.username, credentials.password);
    }
  } catch (error) {
    throw createFailError(
      `Kibana is not reachable at ${kibanaUrl}: ${describeError(error)}. Start Elasticsearch and Kibana first.`
    );
  }
  if (response.status !== 200) {
    throw createFailError(
      `Kibana at ${kibanaUrl} answered HTTP ${response.status} for /api/status as ${credentials.username}.`
    );
  }
  const buildFlavor = response.body.version?.build_flavor ?? 'unknown';
  log.info(`Kibana ${kibanaUrl} as ${credentials.username} (build_flavor: ${buildFlavor})`);
  return { ...credentials, buildFlavor };
};

const findEisConnector = async (send: FlowSend, spaceId: string): Promise<string> => {
  const response = (await send({
    method: 'GET',
    path: scopedPath(spaceId, '/api/actions/connectors'),
    headers: { 'kbn-xsrf': 'context-engine-memory-smoke' },
  })) as FlowResponse<ConnectorSummary[]>;
  const eis = Array.isArray(response.body)
    ? response.body.find(
        ({ connector_type_id: type, config }) =>
          type === '.inference' &&
          config?.provider === 'elastic' &&
          config?.taskType === 'chat_completion'
      )
    : undefined;
  if (!eis) {
    throw createFailError(
      'No chat-capable EIS connector found. Start Elasticsearch with `pnpm es snapshot --eis` and Kibana with `pnpm start --eis`, or pass --connector-id.'
    );
  }
  return eis.id;
};

run(
  async ({ log, flags }) => {
    const config = await getConnectionConfig(flags, log);
    const spaceId = String(flags.space || 'default');
    const timeoutMs =
      (Number.isFinite(Number(flags.timeout)) && Number(flags.timeout) > 0
        ? Number(flags.timeout)
        : DEFAULT_TIMEOUT_SECONDS) * 1000;
    const explicitUser = Boolean(flags['es-username']);

    const detected = await detectKibana({
      kibanaUrl: config.kibanaUrl,
      username: config.username,
      password: config.password,
      explicitUser,
      log,
    });

    let authorization = basicAuthorization(detected.username, detected.password);
    const rawSend = createKibanaSend({
      kibanaUrl: config.kibanaUrl,
      getAuthorization: () => authorization,
    });
    let cancelled = false;
    const ensureActive = () => {
      if (cancelled) {
        throw createFailError('Interrupted.');
      }
    };
    // Once cancelled, the scenario cannot start another request that cleanup would miss.
    const send: FlowSend = async (options) => {
      ensureActive();
      return rawSend(options);
    };
    const flow = createMemorySmokeFlow({ send, spaceId });
    const cleanupFlow = createMemorySmokeFlow({ send: rawSend, spaceId });
    const scenario = createMemorySmokeScenario();

    const esClient = new Client({
      node: config.esUrl,
      auth: { username: detected.username, password: detected.password },
      requestTimeout: ES_REQUEST_TIMEOUT_MS,
      maxRetries: 0,
    });

    const savedSettings: SavedSetting[] = [];
    let apiKeyId: string | undefined;
    let rememberId: string | undefined;
    // Set before the request is sent, so a create that Elasticsearch or Kibana commits after the
    // response deadline is still removed. The names are unique to this run.
    let aiIndexAttempted = false;
    let backingIndexAttempted = false;
    let apiKeyAttempted = false;
    let aiIndexGone = false;
    let backingIndexShared = false;
    const apiKeyName = `memory-smoke-${scenario.runId}`;
    let forgottenId: string | undefined;
    let sessionMemoryCleanedFor: string | undefined | null = null;
    let cleanupRun: Promise<void> = Promise.resolve();

    // Only this message proves the AI index is gone. A bare 404 is also what the routes answer
    // while Context Engine is off in the space, with the AI index still there.
    const isAiIndexNotFound = (response: FlowResponse): boolean =>
      response.status === 404 &&
      (response.body as { message?: string } | null)?.message ===
        `AI index '${scenario.aiIndexId}' not found`;

    // Kibana keeps a backing store that other AI indices still use, and says so in the 200 body.
    const keptSharedBackingStore = (errors: string[] | undefined): boolean =>
      (errors ?? []).some((message) => message.startsWith('Did not delete the backing store'));

    // One pass removes what exists now and is safe to repeat, so a resource that finishes being
    // created after an earlier pass is removed by the next one. Only what the scenario created is touched.
    // Once the scenario has settled and its last pass is done, nothing can be created late any more.
    let esClosed = false;

    const runCleanup = async () => {
      if (esClosed) {
        return;
      }
      const step = async (name: string, action: () => Promise<unknown>) => {
        try {
          await action();
        } catch (error) {
          log.warning(`Cleanup step "${name}" failed: ${describeError(error)}`);
        }
      };

      if (rememberId && forgottenId !== rememberId) {
        const id = rememberId;
        forgottenId = id;
        await step('forget the memory', () => cleanupFlow.forget([id]));
      }
      let aiIndexAbsent = aiIndexGone;
      if (aiIndexAttempted && !aiIndexGone) {
        await step('delete the AI index', async () => {
          const deleted = await cleanupFlow.deleteAiIndex(scenario.aiIndexId, {
            deleteKnowledgeIndicators: true,
            deleteAutomations: true,
          });
          if (deleted.status === 200) {
            // A confirmed delete is final, so later passes skip this step. A not-found answer is
            // not: the registration may still be in flight and finish after this pass.
            aiIndexGone = true;
            aiIndexAbsent = true;
          }
          const errors =
            deleted.status === 200 ? (deleted.body as { errors?: string[] }).errors : [];
          if (keptSharedBackingStore(errors)) {
            backingIndexShared = true;
          }
          if (isAiIndexNotFound(deleted)) {
            aiIndexAbsent = true;
            return;
          }
          if (deleted.status === 200 && !errors?.length) {
            return;
          }
          log.warning(
            `Deleting AI index ${scenario.aiIndexId} did not finish cleanly: HTTP ${
              deleted.status
            } ${JSON.stringify(deleted.body)}. Check for a leftover AI index, backing index or dreaming workflows.`
          );
          if (deleted.status !== 200) {
            // The route removes the entry before it looks at the backing index, so a failure
            // after that point leaves the entry gone. Ask, while Context Engine is still on.
            aiIndexAbsent = isAiIndexNotFound(await cleanupFlow.getAiIndex(scenario.aiIndexId));
          }
        });
      }
      if (backingIndexAttempted && aiIndexAttempted && !aiIndexAbsent) {
        log.warning(
          `Keeping backing index ${scenario.backingIndex}: AI index ${scenario.aiIndexId} may still use it.`
        );
      } else if (backingIndexAttempted && backingIndexShared) {
        // Already warned about with the delete result: Kibana kept it on purpose.
      } else if (backingIndexAttempted) {
        await step('delete the backing index', () =>
          esClient.indices.delete({ index: scenario.backingIndex }, { ignore: [404] })
        );
      }
      if (sessionMemoryCleanedFor !== (rememberId ?? undefined)) {
        sessionMemoryCleanedFor = rememberId ?? undefined;
        // Only these requests need to present themselves as Kibana to reach the system data stream.
        const headers = { 'x-elastic-product-origin': 'kibana' };
        // The tombstone from `_forget` is not searchable until the stream is refreshed.
        await step('refresh the session memory stream', () =>
          esClient.indices.refresh(
            { index: SESSION_MEMORY_DATA_STREAM },
            { ignore: [404], headers }
          )
        );
        try {
          await esClient.deleteByQuery(
            {
              index: SESSION_MEMORY_DATA_STREAM,
              query: { term: { session_id: scenario.sessionId } },
              refresh: true,
            },
            { ignore: [404], headers }
          );
        } catch (error) {
          log.warning(
            `Could not delete the session memory documents (${describeError(error)}). ` +
              `Leftovers in ${SESSION_MEMORY_DATA_STREAM}: session ${scenario.sessionId}, memory ${
                rememberId ?? 'none'
              }.`
          );
        }
      }
      for (const setting of savedSettings.splice(0).reverse()) {
        await step(`restore ${setting.id}`, () =>
          writeSetting(
            createKibanaSend({
              kibanaUrl: config.kibanaUrl,
              getAuthorization: () => basicAuthorization(detected.username, detected.password),
            }),
            setting,
            setting.previous ?? null
          )
        );
      }
      if (apiKeyAttempted) {
        const keyId = apiKeyId;
        await step('invalidate the API key', () =>
          esClient.security.invalidateApiKey(
            keyId ? { ids: [keyId] } : { name: apiKeyName, owner: true }
          )
        );
      }
    };

    const cleanup = () => {
      cleanupRun = cleanupRun.then(runCleanup);
      return cleanupRun;
    };

    let markSettled: () => void = () => {};
    const mainSettled = new Promise<void>((resolve) => {
      markSettled = resolve;
    });

    // run() installs its own SIGINT exit hook, which exits at once. An async exit hook makes it wait.
    const removeExitHook = asyncExitHook(
      async () => {
        log.warning('Interrupted, cleaning up.');
        cancelled = true;
        await Promise.race([mainSettled, sleep(INTERRUPT_SETTLE_MS)]);
        await cleanup();
        // A request still in flight may have created something after that pass.
        await Promise.race([mainSettled, sleep(ES_REQUEST_TIMEOUT_MS)]);
        await cleanup();
      },
      { wait: INTERRUPT_CLEANUP_WAIT_MS }
    );

    let verdict: 'PASS' | 'FAIL' = 'FAIL';
    let failure = 'The scenario did not finish.';
    let executionIds: string[] = [];
    try {
      log.info(`Scenario ${scenario.runId}: ${scenario.fact}`);

      const connectorId = flags['connector-id']
        ? String(flags['connector-id'])
        : await findEisConnector(send, spaceId);
      log.info(`Dreaming connector: ${connectorId}`);

      const spaceSettingsPath = scopedPath(spaceId, '/internal/kibana/settings');
      savedSettings.push(
        await readSetting(send, spaceSettingsPath, CONTEXT_ENGINE_ENABLED_SETTING_ID),
        await readSetting(
          send,
          '/internal/kibana/global_settings',
          CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID
        )
      );
      for (const setting of savedSettings) {
        await writeSetting(send, setting, true);
      }
      await sleep(SETTINGS_CACHE_WAIT_MS);
      ensureActive();

      const profile = await esClient.security.activateUserProfile({
        grant_type: 'password',
        username: detected.username,
        password: detected.password,
      });
      apiKeyAttempted = true;
      const apiKey = await esClient.security
        .createApiKey({
          name: apiKeyName,
          expiration: '1h',
        })
        .catch((error: { statusCode?: number }) => {
          apiKeyAttempted = !isDefinitiveRejection(error.statusCode);
          throw error;
        });
      apiKeyId = apiKey.id;
      const { api_keys: keys } = await esClient.security.getApiKey({
        id: apiKey.id,
        with_profile_uid: true,
      });
      const profileUid = keys[0]?.profile_uid ?? profile.uid;
      if (!profileUid) {
        throw createFailError('No user profile uid is available for the connecting user.');
      }
      ensureActive();
      authorization = `ApiKey ${apiKey.encoded}`;

      backingIndexAttempted = true;
      await esClient.indices
        .create({ index: scenario.backingIndex })
        .catch((error: { statusCode?: number }) => {
          // A name that already exists is not this run's to delete.
          backingIndexAttempted = !isDefinitiveRejection(error.statusCode);
          throw error;
        });
      ensureActive();
      aiIndexAttempted = true;
      const registered = await flow.registerAiIndex(scenario.aiIndexId, scenario.backingIndex);
      if (registered.status !== 201) {
        aiIndexAttempted = !isDefinitiveRejection(registered.status);
        throw createFailError(
          `Registering the AI index failed: HTTP ${registered.status} ${JSON.stringify(registered.body)}`
        );
      }

      const dreamingConfig = await flow.putDreaming(
        scenario.aiIndexId,
        scenario.dreamingConfig(connectorId)
      );
      if (dreamingConfig.status !== 200) {
        throw createFailError(
          `Configuring dreaming failed: HTTP ${dreamingConfig.status} ${JSON.stringify(dreamingConfig.body)}`
        );
      }
      const dreamingWorkflowId = dreamingConfig.body.workflow_ids.find((id) =>
        id.startsWith('system-context-engine-dreaming-')
      );

      if (!dreamingWorkflowId) {
        throw createFailError('Dreaming installed no dreaming workflow for the AI index.');
      }
      // A readiness wait only: if it cannot tell, the verdict still comes from `_recall` alone.
      try {
        await flow.waitUntilDreamingSettled({
          workflowId: dreamingWorkflowId,
          timeoutMs: INSTALL_RUN_TIMEOUT_MS,
          appearMs: INSTALL_RUN_APPEAR_MS,
        });
      } catch (error) {
        ensureActive();
        log.warning(
          `Could not confirm the install-time dreaming run finished: ${describeError(error)}`
        );
      }

      const body = {
        session_id: scenario.sessionId,
        content: scenario.fact,
        ai_index_ids: [scenario.aiIndexId],
      };
      const remembered = await flow.remember(body);
      if (remembered.status !== 202) {
        throw createFailError(
          `_remember failed: HTTP ${remembered.status} ${JSON.stringify(remembered.body)}`
        );
      }
      rememberId = remembered.body.id;
      log.info(`Remembered memory ${rememberId} in session ${scenario.sessionId}`);

      try {
        await flow.waitUntilRememberedVisible({
          rememberId,
          body,
          timeoutMs: REMEMBERED_VISIBLE_TIMEOUT_MS,
        });
      } catch (error) {
        failure = `The remembered memory never became visible: ${describeError(error)}`;
        throw createFailError(failure);
      }

      const dreamRun = await flow.runDreaming(scenario.aiIndexId);
      executionIds = dreamRun.body.executions?.map(({ execution_id: id }) => id) ?? [];
      log.info(`Dreaming executions: ${JSON.stringify(dreamRun.body)}`);
      const started = dreamRun.body.executions?.some(
        ({ workflow_id: id }) => id === dreamingWorkflowId
      );
      if (dreamRun.status !== 200 || !started) {
        failure = `The dreaming workflow did not start: HTTP ${dreamRun.status} ${JSON.stringify(dreamRun.body)}`;
        throw createFailError(failure);
      }

      log.info(`Recalling: ${scenario.recallQuery} (no session ids)`);
      try {
        const { result } = await flow.pollRecall({
          query: scenario.recallQuery,
          userId: profileUid,
          aiIndexId: scenario.aiIndexId,
          matches: scenario.containsFact,
          timeoutMs,
          intervalMs: RECALL_INTERVAL_MS,
        });
        log.info(`Matching recall result: ${JSON.stringify(result)}`);
        verdict = 'PASS';
      } catch (error) {
        const last = error instanceof FlowTimeoutError ? JSON.stringify(error.lastResponse) : '';
        failure = `${describeError(error)}. Last recall response: ${last}`;
        log.error(failure);
        log.error(`Dreaming execution ids: ${executionIds.join(', ')}`);
      }
    } catch (error) {
      if (failure === 'The scenario did not finish.') {
        failure = describeError(error);
      }
      log.error(failure);
    } finally {
      await cleanup();
      esClosed = true;
      await esClient.close().catch(() => undefined);
      removeExitHook();
      markSettled();
    }

    if (verdict === 'PASS') {
      log.success('PASS');
      return;
    }
    throw createFailError(`FAIL: ${failure}`);
  },
  {
    description:
      'Remembers a fact, dreams it into an AI index with a real EIS model, and checks that recall returns it.',
    flags: {
      string: [
        'kibana-url',
        'es-url',
        'es-username',
        'es-password',
        'connector-id',
        'space',
        'timeout',
      ],
      default: { space: 'default' },
      help: `
        --kibana-url <url>     Kibana base URL (default: from kibana.dev.yml)
        --es-url <url>         Elasticsearch URL (default: http://localhost:9200)
        --es-username <user>   Username (default: elastic)
        --es-password <pass>   Password (default: changeme)
        --connector-id <id>    Dreaming connector (default: the first EIS connector)
        --space <id>           Kibana space (default: default)
        --timeout <seconds>    How long to wait for recall (default: ${DEFAULT_TIMEOUT_SECONDS})

        Usage:
          node scripts/context_engine_memory_smoke.js
      `,
    },
  }
);
