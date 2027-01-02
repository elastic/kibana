/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { concatMap, distinctUntilChanged, tap, type Subscription } from 'rxjs';
import { schema, type TypeOf } from '@kbn/config-schema';
import type {
  Logger,
  CoreSetup,
  CoreStart,
  SavedObjectsClientContract,
  SavedObjectsFindResult,
} from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import { SPACES_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import {
  getUiamApiKeyId,
  type IntervalSchedule,
  type TaskManagerSetupContract,
  type TaskManagerStartContract,
  type ConcreteTaskInstance,
} from '@kbn/task-manager-plugin/server';
import { API_KEY_PENDING_INVALIDATION_TYPE, RULE_SAVED_OBJECT_TYPE } from '../saved_objects';
import { bulkMarkApiKeysForInvalidation } from '../invalidate_pending_api_keys/bulk_mark_api_keys_for_invalidation';
import type { AlertingPluginsStart } from '../plugin';
import type { RawRule } from '../types';
import { probeUiamApiKey } from './probe_uiam_api_key';

export const REPLACE_REFUSED_UIAM_API_KEYS_FLAG = 'alerting.rules.replaceRefusedUiamApiKeys';
export const TASK_ID = 'replace_refused_uiam_api_keys';
export const TASK_TYPE = `alerting:${TASK_ID}`;
/** The work is done in the first run. Later runs return at once, see `state.done`. */
export const TASK_SCHEDULE: IntervalSchedule = { interval: '1d' };
const TASK_TIMEOUT = '15m';
const TAGS = ['serverless', 'alerting', 'replace-refused-uiam-api-keys', 'background-task'];
const RULES_PER_PAGE = 100;
const PROBE_CONCURRENCY = 10;
/**
 * A key UIAM has just minted may not be readable yet, so a new key that fails to authenticate is
 * tested again this many times before it is given up on.
 */
const NEW_KEY_PROBE_RETRIES = 3;
const NEW_KEY_PROBE_RETRY_DELAY_MS = 1000;

const stateSchemaByVersion = {
  1: {
    up: (state: Record<string, unknown>) => ({ done: state.done === true }),
    schema: schema.object({ done: schema.boolean() }),
  },
};
type TaskState = TypeOf<(typeof stateSchemaByVersion)[1]['schema']>;
export const emptyState: TaskState = { done: false };

type RuleSavedObject = SavedObjectsFindResult<RawRule>;
interface RuleWithNewKey {
  rule: RuleSavedObject;
  newUiamApiKey: string;
}
interface Counts {
  tested: number;
  replaced: number;
  failed: number;
  /**
   * Rules whose key, old or new, could not be tested, or that changed before their new key was
   * written. They are tried again in the next run.
   */
  untested: number;
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The shape alerting stores a UIAM API key it manages in: the id is needed to invalidate it. */
const encodeUiamApiKey = (id: string, key: string): string =>
  Buffer.from(`${id}:${key}`).toString('base64');

/**
 * One-off task for the few serverless projects whose rules hold a UIAM API key that Elasticsearch
 * refuses to authorize. It replaces each such key with one converted from the rule's
 * Elasticsearch API key, on the projects that have the feature flag on. It runs until every key
 * could be tested, then stops. To run it again, turn the flag off and on.
 */
export class ReplaceRefusedUiamApiKeysTask {
  private readonly logger: Logger;
  private readonly isServerless: boolean;
  private featureFlagSubscription: Subscription | undefined;
  /** The flag value as it arrives. A run reads this one. */
  private latestFlagValue: boolean | undefined;
  /** The flag value the scheduling last acted on, which can lag behind the latest one. */
  private appliedFlagValue: boolean | undefined;

  constructor({ logger, isServerless }: { logger: Logger; isServerless: boolean }) {
    this.logger = logger;
    this.isServerless = isServerless;
  }

  public register({
    core,
    taskManager,
  }: {
    core: CoreSetup<AlertingPluginsStart>;
    taskManager: TaskManagerSetupContract;
  }): void {
    if (!this.isServerless) {
      return;
    }
    taskManager.registerTaskDefinitions({
      [TASK_TYPE]: {
        title: 'Replace the UIAM API keys of rules that Elasticsearch refuses (one-off)',
        timeout: TASK_TIMEOUT,
        stateSchemaByVersion,
        createTaskRunner: ({ taskInstance, signal }) => ({
          run: () => this.runTask(taskInstance, core, signal),
          cancel: async () => {},
        }),
      },
    });
  }

  public start = async ({
    core,
    taskManager,
  }: {
    core: CoreStart;
    taskManager: TaskManagerStartContract;
  }): Promise<void> => {
    if (!this.isServerless) {
      return;
    }
    this.featureFlagSubscription = core.featureFlags
      .getBooleanValue$(REPLACE_REFUSED_UIAM_API_KEYS_FLAG, false)
      .pipe(
        distinctUntilChanged(),
        tap((enabled: boolean) => {
          this.latestFlagValue = enabled;
        }),
        // One change at a time: scheduling must not start while a removal is still running, or
        // it finds the task that is about to be removed and schedules nothing.
        concatMap((enabled: boolean) => this.applyFlag(enabled, taskManager))
      )
      .subscribe();
  };

  public stop = (): void => {
    this.featureFlagSubscription?.unsubscribe();
    this.featureFlagSubscription = undefined;
  };

  private applyFlag = async (
    enabled: boolean,
    taskManager: TaskManagerStartContract
  ): Promise<void> => {
    // The task is also removed when the first value is `false`: the flag may have been turned
    // off while Kibana was down, and the task would then still be there.
    const previousValue = this.appliedFlagValue;
    this.appliedFlagValue = enabled;
    try {
      if (enabled && previousValue !== true) {
        await taskManager.ensureScheduled({
          id: TASK_ID,
          taskType: TASK_TYPE,
          schedule: TASK_SCHEDULE,
          state: emptyState,
          params: {},
        });
        this.logger.info(`Task ${TASK_TYPE} scheduled`, { tags: TAGS });
      } else if (!enabled) {
        await taskManager.removeIfExists(TASK_ID);
        if (previousValue === true) {
          this.logger.info(`Task ${TASK_TYPE} removed`, { tags: TAGS });
        }
      }
    } catch (error) {
      this.logger.error(
        `Error ${enabled ? 'scheduling' : 'removing'} task ${TASK_TYPE}: ${getErrorMessage(error)}`,
        { tags: TAGS }
      );
    }
  };

  private runTask = async (
    taskInstance: ConcreteTaskInstance,
    core: CoreSetup<AlertingPluginsStart>,
    signal: AbortSignal
  ): Promise<{ state: TaskState }> => {
    if (taskInstance.state?.done === true) {
      return { state: { done: true } };
    }
    // The task can still be there with the flag off, until this node removes it. The flag value
    // is the last one this node saw.
    if (this.latestFlagValue !== true) {
      this.logger.info(`Task ${TASK_TYPE} did not run: its feature flag is off`, { tags: TAGS });
      return { state: { done: false } };
    }

    const [coreStart, plugins] = await core.getStartServices();
    const uiamConvert = coreStart.security.authc.apiKeys.uiam?.convert;
    if (!uiamConvert) {
      throw new Error('UIAM convert API is not available');
    }
    const encryptedSavedObjectsClient = plugins.encryptedSavedObjects.getClient({
      includedHiddenTypes: [RULE_SAVED_OBJECT_TYPE],
    });
    // Rules are updated across spaces with an explicit namespace per rule. The Spaces extension
    // rejects an explicit namespace outside the default space, so it is left out.
    const savedObjectsClient = coreStart.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [RULE_SAVED_OBJECT_TYPE, API_KEY_PENDING_INVALIDATION_TYPE],
      excludedExtensions: [SPACES_EXTENSION_ID],
    });
    const probe = (uiamApiKey: string, retriesWhenUnauthenticated = 0) =>
      probeUiamApiKey({
        elasticsearch: coreStart.elasticsearch,
        uiamApiKey,
        signal,
        retriesWhenUnauthenticated,
        retryDelayMs: NEW_KEY_PROBE_RETRY_DELAY_MS,
      });

    const counts: Counts = { tested: 0, replaced: 0, failed: 0, untested: 0 };
    const rulesFinder =
      await encryptedSavedObjectsClient.createPointInTimeFinderDecryptedAsInternalUser<RawRule>({
        type: RULE_SAVED_OBJECT_TYPE,
        perPage: RULES_PER_PAGE,
        namespaces: ['*'],
      });

    try {
      for await (const { saved_objects: rules } of rulesFinder.find()) {
        signal.throwIfAborted();

        // Only a key that alerting granted or converted is replaced: it is stored with its id,
        // which is needed to invalidate it afterwards.
        const rulesToTest = rules.filter(
          ({ attributes: { apiKey, uiamApiKey, apiKeyCreatedByUser, uiamApiKeyExternal } }) =>
            apiKey &&
            uiamApiKey &&
            apiKeyCreatedByUser !== true &&
            uiamApiKeyExternal !== true &&
            getUiamApiKeyId(uiamApiKey)
        );
        counts.tested += rulesToTest.length;

        const currentKeyResults = await pMap(
          rulesToTest,
          ({ attributes }) => probe(attributes.uiamApiKey ?? ''),
          { concurrency: PROBE_CONCURRENCY }
        );
        const rulesWithRefusedKey = rulesToTest.filter(
          (_, index) => currentKeyResults[index].outcome === 'unauthorized'
        );
        rulesToTest.forEach((rule, index) => {
          const result = currentKeyResults[index];
          if (result.outcome === 'error') {
            counts.untested++;
            this.logger.warn(
              `The UIAM API key of rule ${rule.id} could not be tested: ${result.message}`,
              { tags: TAGS }
            );
          }
        });
        if (rulesWithRefusedKey.length === 0) {
          continue;
        }

        const convertedRules = await this.convertApiKeys(
          rulesWithRefusedKey,
          uiamConvert,
          counts,
          savedObjectsClient
        );

        // A converted key that Elasticsearch does not accept either is not written to its rule.
        const newKeyResults = await pMap(
          convertedRules,
          ({ newUiamApiKey }) => probe(newUiamApiKey, NEW_KEY_PROBE_RETRIES),
          { concurrency: PROBE_CONCURRENCY }
        );
        const rulesToUpdate: RuleWithNewKey[] = [];
        const unusedApiKeys: string[] = [];
        convertedRules.forEach((convertedRule, index) => {
          const result = newKeyResults[index];
          if (result.outcome === 'authorized') {
            rulesToUpdate.push(convertedRule);
            return;
          }
          if (result.outcome === 'error') {
            counts.untested++;
          } else {
            counts.failed++;
          }
          unusedApiKeys.push(convertedRule.newUiamApiKey);
          this.logger.warn(
            `The UIAM API key converted for rule ${convertedRule.rule.id} was not accepted (${result.outcome}): ${result.message}`,
            { tags: TAGS }
          );
        });
        // These keys are on no rule, so they are queued before the rules are written: an error
        // of that write must not leave them behind.
        if (unusedApiKeys.length > 0) {
          await bulkMarkApiKeysForInvalidation(
            { apiKeys: unusedApiKeys },
            this.logger,
            savedObjectsClient
          );
        }
        const apiKeysToInvalidate: string[] = [];

        if (rulesToUpdate.length > 0) {
          // No key is invalidated when this throws: Elasticsearch may have written the rules
          // before the error, and then the new keys are the ones in use.
          const { saved_objects: updatedRules } = await savedObjectsClient.bulkUpdate<RawRule>(
            rulesToUpdate.map(({ rule, newUiamApiKey }) => ({
              type: RULE_SAVED_OBJECT_TYPE,
              id: rule.id,
              // All the attributes are written, as the encrypted ones cannot be updated alone.
              attributes: {
                ...rule.attributes,
                uiamApiKey: newUiamApiKey,
                uiamApiKeyExternal: false,
              },
              version: rule.version,
              mergeAttributes: false,
              namespace: rule.namespaces?.[0],
            }))
          );
          updatedRules.forEach((updatedRule, index) => {
            const { rule, newUiamApiKey } = rulesToUpdate[index];
            if (isSavedObjectErrorResult(updatedRule)) {
              // A rule writes to its saved object in every run, so a conflict is expected now
              // and then. The rule is tried again in the next run.
              if (updatedRule.error.statusCode === 409) {
                counts.untested++;
              } else {
                counts.failed++;
              }
              apiKeysToInvalidate.push(newUiamApiKey);
              this.logger.warn(
                `Error updating rule ${rule.id} with its new UIAM API key: ${updatedRule.error.message}`,
                { tags: TAGS }
              );
              return;
            }
            counts.replaced++;
            apiKeysToInvalidate.push(rule.attributes.uiamApiKey ?? '');
            this.logger.info(`Replaced the UIAM API key of rule ${rule.id}`, { tags: TAGS });
          });
        }

        if (apiKeysToInvalidate.length > 0) {
          await bulkMarkApiKeysForInvalidation(
            { apiKeys: apiKeysToInvalidate },
            this.logger,
            savedObjectsClient
          );
        }
      }
    } finally {
      await rulesFinder.close();
    }

    const summary = `${counts.tested} UIAM API keys tested, ${counts.replaced} replaced, ${counts.failed} could not be replaced`;
    if (counts.untested > 0) {
      this.logger.warn(
        `Task ${TASK_TYPE} will run again: ${summary}, ${counts.untested} have to be tried again`,
        { tags: TAGS }
      );
      return { state: { done: false } };
    }
    this.logger.info(`Task ${TASK_TYPE} is done: ${summary}`, { tags: TAGS });
    return { state: { done: true } };
  };

  private convertApiKeys = async (
    rules: RuleSavedObject[],
    uiamConvert: NonNullable<CoreStart['security']['authc']['apiKeys']['uiam']>['convert'],
    counts: Counts,
    savedObjectsClient: SavedObjectsClientContract
  ): Promise<RuleWithNewKey[]> => {
    const response = await uiamConvert(rules.map(({ attributes }) => attributes.apiKey ?? ''));
    if (response?.results.length !== rules.length) {
      // The keys of a short answer cannot be matched to their rules, so they are given up.
      const unusedApiKeys = (response?.results ?? []).flatMap((result) =>
        result.status === 'success' ? [encodeUiamApiKey(result.id, result.key)] : []
      );
      if (unusedApiKeys.length > 0) {
        await bulkMarkApiKeysForInvalidation(
          { apiKeys: unusedApiKeys },
          this.logger,
          savedObjectsClient
        );
      }
      throw new Error('The UIAM convert API did not answer for every API key');
    }
    const convertedRules: RuleWithNewKey[] = [];
    response.results.forEach((result, index) => {
      const rule = rules[index];
      if (result.status === 'success') {
        convertedRules.push({
          rule,
          newUiamApiKey: encodeUiamApiKey(result.id, result.key),
        });
        return;
      }
      counts.failed++;
      this.logger.warn(
        `Error converting the API key of rule ${rule.id} (${result.code}): ${result.message}`,
        { tags: TAGS }
      );
    });
    return convertedRules;
  };
}
