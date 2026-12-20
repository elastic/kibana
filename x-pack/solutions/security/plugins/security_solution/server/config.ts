/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import type { PluginInitializerContext } from '@kbn/core/server';
import { DEFAULT_ALERT_SAMPLE_SIZE } from './lib/entity_analytics/risk_score/constants';
import { SIGNALS_INDEX_KEY, DEFAULT_SIGNALS_INDEX } from '../common/constants';
import type { ExperimentalFeatures } from '../common/experimental_features';
import { parseExperimentalConfigValue } from '../common/experimental_features';
import { parseConfigSettings, type ConfigSettings } from '../common/config_settings';

/**
 * Validates if the value provided is a valid duration for use with Task Manager (ex. 5m, 4s)
 */
const isValidTaskManagerDuration = (value: string): string | undefined => {
  if (!/^\d+[s,m]{1}$/.test(value)) {
    return `Invalid duration [${value}]. Value must be a number followed by either 's' for seconds or 'm' for minutes `;
  }
};

export const configSchema = schema.object({
  maxRuleImportExportSize: schema.number({ defaultValue: 10000 }),
  maxRuleImportPayloadBytes: schema.number({ defaultValue: 10485760 }),
  maxTimelineImportExportSize: schema.number({ defaultValue: 10000 }),
  maxTimelineImportPayloadBytes: schema.number({ defaultValue: 10485760 }),

  /**
   * This is used within the merge strategies:
   * server/lib/detection_engine/rule_types/utils/source_fields_merging
   *
   * For determining which strategy for merging "fields" and "_source" together to get
   * runtime fields, constant keywords, etc...
   *
   * "missingFields" (default) This will only merge fields that are missing from the _source and exist in the fields.
   * "noFields" This will turn off all merging of runtime fields, constant keywords from fields.
   * "allFields" This will merge and overwrite anything found within "fields" into "_source" before indexing the data.
   */
  alertMergeStrategy: schema.oneOf(
    [schema.literal('allFields'), schema.literal('missingFields'), schema.literal('noFields')],
    {
      defaultValue: 'missingFields',
    }
  ),

  /**
   * This is used within the merge strategies:
   * server/lib/detection_engine/rule_types/utils/source_fields_merging
   *
   * For determining if we need to ignore particular "fields" and not merge them with "_source" such as
   * runtime fields, constant keywords, etc...
   *
   * This feature and functionality is mostly as "safety feature" meaning that we have had bugs in the past
   * where something down the stack unexpectedly ends up in the fields API which causes documents to not
   * be indexable. Rather than changing alertMergeStrategy to be "noFields", you can use this array to add
   * any problematic values.
   *
   * You can use plain dotted notation strings such as "host.name" or a regular expression such as "/host\..+/"
   */
  alertIgnoreFields: schema.arrayOf(schema.string(), {
    defaultValue: [],
    validate(ignoreFields) {
      const errors = ignoreFields.flatMap((ignoreField, index) => {
        if (ignoreField.startsWith('/') && ignoreField.endsWith('/')) {
          try {
            new RegExp(ignoreField.slice(1, -1));
            return [];
          } catch (error) {
            return [`"${error.message}" at array position ${index}`];
          }
        } else {
          return [];
        }
      });
      if (errors.length !== 0) {
        return errors.join('. ');
      } else {
        return undefined;
      }
    },
  }),
  [SIGNALS_INDEX_KEY]: schema.string({ defaultValue: DEFAULT_SIGNALS_INDEX }),

  /**
   * For internal use. A list of string values (comma delimited) that will enable experimental
   * type of functionality that is not yet released. Valid values for this settings need to
   * be defined in:
   * `x-pack/solutions/security/plugins/security_solution/common/experimental_features.ts`
   * under the `allowedExperimentalValues` object
   *
   * @example
   * xpack.securitySolution.enableExperimental:
   *   - someCrazyFeature
   *   - someEvenCrazierFeature
   */
  enableExperimental: schema.arrayOf(schema.string(), {
    defaultValue: () => [],
  }),

  /**
   * Endpoint Artifacts Configuration: the interval between runs of the task that builds the
   * artifacts and associated manifest.
   */
  packagerTaskInterval: schema.string({ defaultValue: '60s' }),

  /**
   * Endpoint Artifacts Configuration: timeout value for how long the task should run.
   */
  packagerTaskTimeout: schema.string({ defaultValue: '20m' }),

  /**
   * Artifacts Configuration for package policy update concurrency
   */
  packagerTaskPackagePolicyUpdateBatchSize: schema.number({ defaultValue: 25, max: 50, min: 1 }),

  /**
   * Complete External Response Actions task: interval duration
   */
  completeExternalResponseActionsTaskInterval: schema.string({
    defaultValue: '60s',
    validate: isValidTaskManagerDuration,
  }),

  /**
   * Complete External Response Actions task: Timeout value for how long the task should run
   */
  completeExternalResponseActionsTaskTimeout: schema.string({
    defaultValue: '5m',
    validate: isValidTaskManagerDuration,
  }),

  /**
   * For internal use. Specify which version of the Detection Rules fleet package to install
   * when upgrading rules. If not provided, the latest compatible package will be installed,
   * or if running from a dev environment or -SNAPSHOT build, the latest pre-release package
   * will be used (if fleet is available or not within an airgapped environment).
   *
   * Note: This is for `upgrade only`, which occurs as part of the Security Solution
   * initialization flow triggered via `POST /api/security_solution/initialize`. The package
   * version specified in `fleet_packages.json` in project root will always be installed first
   * on Kibana start if the package is not already installed.
   */
  prebuiltRulesPackageVersion: schema.maybe(schema.string()),
  enabled: schema.boolean({ defaultValue: true }),
  enableUiSettingsValidations: schema.boolean({ defaultValue: false }),

  /**
   * The Max number of Bytes allowed for the `upload` endpoint response action
   */
  maxUploadResponseActionFileBytes: schema.number({
    defaultValue: 200 * 2 ** 20, // 200MiB
    max: Number.MAX_SAFE_INTEGER,
  }),

  /**
   * The max file size allowed for files uploaded to the Endpoint (Elastic Defend) Scripts library
   */
  maxEndpointScriptFileSize: schema.number({
    defaultValue: 26214400, // 25MB,
    max: Number.MAX_SAFE_INTEGER,
  }),

  /**
   * Disables the auto-install/enable of the Elastic Defend SIEM rule.
   * Whenever a Policy is created via Fleet's API, we check if the corresponding Elastic Defend SIEM
   * rule is installed/enabled in the active space, and if not, we auto-install it. Set this configuration
   * setting to `false` to disable that behavior
   */
  disableEndpointRuleAutoInstall: schema.boolean({ defaultValue: false }),

  /**
   * Defines the settings for a specific offering of the Security Solution app.
   * They override the default values.
   * @example
   * xpack.securitySolution.offeringSettings: {
   *  "ILMEnabled": false,
   * }
   */
  offeringSettings: schema.recordOf(schema.string(), schema.boolean(), {
    defaultValue: {},
  }),
  entityAnalytics: schema.object({
    riskEngine: schema.object({
      alertSampleSizePerShard: schema.number({ defaultValue: DEFAULT_ALERT_SAMPLE_SIZE }),
      esqlProfiling: schema.boolean({ defaultValue: true }),
      esqlProfilingInterval: schema.number({
        defaultValue: 20,
        min: 1,
        max: Number.MAX_SAFE_INTEGER,
        validate: (value) =>
          Number.isInteger(value) ? undefined : 'Expected a whole number of pages',
      }),
    }),
    /** The blast radius daily job. Each setting takes effect when Kibana restarts. */
    blastRadius: schema.object({
      /**
       * Requests to Elasticsearch the daily job keeps open at once: searches while it reads relationships
       * (only hops of over 65,536 entities use more than one), then bulk requests while it writes results.
       */
      requestsInFlight: schema.number({ defaultValue: 4, min: 1, max: 4 }),
      /** A run that reads more relationships than this stops and writes nothing. */
      maxRelationshipsRead: schema.number({
        defaultValue: 100_000_000,
        min: 1,
        max: 2_000_000_000,
      }),
      /**
       * Measurement only: writes a per-hop log and a run record under Kibana's data path. Setting the
       * logger plugins.securitySolution.blastRadius.runRecord to debug logs the same instead.
       */
      runRecord: schema.boolean({ defaultValue: false }),
    }),
    /**
     * The graph daily job: A2 to A8 on the space's whole graph. Each setting here takes effect when
     * Kibana restarts. Whether the job leaves the graph in Elasticsearch or holds it in Kibana's
     * memory is not here: it is an advanced setting of each space
     * (`securitySolution:graphDailyJobMode`), read at the start of each run.
     */
    graphDailyJob: schema.object({
      /**
       * Requests to Elasticsearch the daily job keeps open at once: searches while it reads the graph
       * (each read is cut into this many slices), then bulk requests while it writes results.
       */
      requestsInFlight: schema.number({ defaultValue: 4, min: 1, max: 4 }),
      /** A space with more entities than this is not read: the run stops and writes nothing. */
      maxEntities: schema.number({ defaultValue: 10_000_000, min: 1, max: 2_000_000_000 }),
      /** A run that reads more relationships than this stops and writes nothing. */
      maxRelationshipsRead: schema.number({
        defaultValue: 100_000_000,
        min: 1,
        max: 2_000_000_000,
      }),
      /** Links A7 picks: the fixes that cut the most attack paths. */
      fixes: schema.number({ defaultValue: 10, min: 1, max: 100 }),
      /** The most passes of risk propagation (A4) and of clustering (A5). */
      passes: schema.number({ defaultValue: 20, min: 1, max: 1000 }),
      /**
       * Risk propagation stops after the first pass that moves no entity's risk by more than this
       * share of the largest risk, as clustering stops once no label changes. 0 runs every pass.
       */
      riskTolerance: schema.number({ defaultValue: 0.001, min: 0, max: 1 }),
      /**
       * In the bounded mode, the memory the job leaves free in Kibana's container: a run that would
       * pass it stops with the outcome `memory_limit`, in place of the container being killed. 0,
       * the default, never stops a run: the job only records what the container holds and has left.
       */
      memoryReserveMb: schema.number({ defaultValue: 0, min: 0, max: 65_536 }),
      /**
       * In the bounded mode, what the job is expected to hold per entity at its peak, recorded
       * beside what the container has free. With a memoryReserveMb, a space whose entities would
       * need more than is free is not read at all. Measured on the test graphs, of about 3
       * relationships an entity; a denser graph holds more.
       */
      estimatedBytesPerEntity: schema.number({ defaultValue: 250, min: 0, max: 100_000 }),
    }),
    assetCriticality: schema.object({
      csvUpload: schema.object({
        errorRetries: schema.number({ defaultValue: 1 }),
        maxBulkRequestBodySizeBytes: schema.number({ defaultValue: 100_000 }), // 100KB
      }),
    }),
    alertEntityIdBackfill: schema.object({
      /**
       * Kill switch for the one-off task that stamps `kibana.alert.entity.id` onto alerts written
       * before the field existed.
       */
      enabled: schema.boolean({ defaultValue: true }),
    }),
    entityStore: schema.object({
      syncDelay: schema.duration({ defaultValue: '60s' }),
      frequency: schema.duration({ defaultValue: '60s' }),
      developer: schema.object({
        pipelineDebugMode: schema.boolean({ defaultValue: false }),
      }),
    }),
    monitoring: schema.object({
      privileges: schema.object({
        users: schema.object({
          maxPrivilegedUsersAllowed: schema.number({ defaultValue: 10000 }),
          csvUpload: schema.object({
            errorRetries: schema.number({ defaultValue: 1 }),
            maxBulkRequestBodySizeBytes: schema.number({ defaultValue: 100_000 }), // 100KB
          }),
        }),
      }),
    }),
  }),
  siemRuleMigrations: schema.maybe(
    schema.object({
      elserInferenceId: schema.maybe(schema.string()),
    })
  ),
  cdn: schema.maybe(
    schema.object({
      url: schema.maybe(schema.string()),
      // PEM-encoded public key used to verify the global artifact manifest signature.
      publicKey: schema.maybe(schema.string()),
    })
  ),
  telemetry: schema.maybe(
    schema.object({
      queryConfig: schema.object({
        pageSize: schema.maybe(schema.number()),
        maxResponseSize: schema.maybe(schema.number()),
        maxCompressedResponseSize: schema.maybe(schema.number()),
      }),
    })
  ),
});

export type ConfigSchema = TypeOf<typeof configSchema>;

export type ConfigType = Omit<ConfigSchema, 'offeringSettings'> & {
  experimentalFeatures: ExperimentalFeatures;
  settings: ConfigSettings;
  enableUiSettingsValidations: boolean;
};

export const createConfig = (context: PluginInitializerContext): ConfigType => {
  const pluginConfig = context.config.get<TypeOf<typeof configSchema>>();
  const logger = context.logger.get('config');

  const { invalid, features: experimentalFeatures } = parseExperimentalConfigValue(
    pluginConfig.enableExperimental
  );

  if (invalid.length) {
    logger.warn(`Unsupported "xpack.securitySolution.enableExperimental" values detected.
The following configuration values are no longer supported and should be removed from the kibana configuration file:

    xpack.securitySolution.enableExperimental:
${invalid.map((key) => `      - ${key}`).join('\n')}
`);
  }

  const { invalid: invalidConfigSettings, settings } = parseConfigSettings(
    pluginConfig.offeringSettings
  );

  if (invalidConfigSettings.length) {
    logger.warn(`Unsupported "xpack.securitySolution.offeringSettings" values detected.
The following configuration values are no longer supported and should be removed from the kibana configuration file:
${invalidConfigSettings.map((key) => `      - ${key}`).join('\n')}
`);
  }

  return {
    ...pluginConfig,
    experimentalFeatures,
    settings,
  };
};
