/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import {
  ROOT_CONTEXT_NAME,
  DEFAULT_APPENDER_NAME,
  getLoggerContext,
  getParentLoggerContext,
} from '@kbn/core-logging-common-internal';
import type {
  AppenderConfigType,
  LoggerConfigType,
  LoggerRateLimitConfig,
  PluginAppenderConfigType,
} from '@kbn/core-logging-server';
import type { MetaFilterConfig } from '@kbn/logging';
import { Appenders, pluginAppendersSchema } from './appenders/appenders';

// We need this helper for the types to be correct
// (otherwise it assumes an array of A|B instead of a tuple [A,B])
const toTuple = <A, B>(a: A, b: B): [A, B] => [a, b];

const makeLevelValues = () =>
  [
    schema.literal('all'),
    schema.literal('fatal'),
    schema.literal('error'),
    schema.literal('warn'),
    schema.literal('info'),
    schema.literal('debug'),
    schema.literal('trace'),
    schema.literal('off'),
  ] as [
    ReturnType<typeof schema.literal<'all'>>,
    ReturnType<typeof schema.literal<'fatal'>>,
    ReturnType<typeof schema.literal<'error'>>,
    ReturnType<typeof schema.literal<'warn'>>,
    ReturnType<typeof schema.literal<'info'>>,
    ReturnType<typeof schema.literal<'debug'>>,
    ReturnType<typeof schema.literal<'trace'>>,
    ReturnType<typeof schema.literal<'off'>>,
  ];

const levelSchema = schema.oneOf(makeLevelValues(), { defaultValue: 'info' });

/** Level schema without a default — used in contexts where omitting the level should be a validation error. */
const requiredLevelSchema = schema.oneOf(makeLevelValues());

// until we have feature parity between browser and server logging, we need to define distinct logger schemas
const browserLoggerSchema = schema.object({
  name: schema.string(),
  level: levelSchema,
});

const browserConfig = schema.object({
  root: schema.object({
    level: levelSchema,
  }),
  loggers: schema.arrayOf(browserLoggerSchema, {
    defaultValue: [],
    maxSize: 100,
  }),
});

const metaFilterMatchSchema = schema.recordOf(
  schema.string({ maxLength: 256 }),
  schema.oneOf([schema.string({ maxLength: 1024 }), schema.number(), schema.boolean()]),
  {
    validate: (value) => {
      const keys = Object.keys(value);
      if (keys.length === 0) {
        return 'match must not be empty';
      }
      if (keys.length > 10) {
        return 'match must not contain more than 10 keys';
      }
      return undefined;
    },
  }
);

const metaFilterSchema = schema.object({
  type: schema.literal('meta'),
  match: metaFilterMatchSchema,
  level: requiredLevelSchema,
});

const rateLimitSchema = schema.object(
  {
    enabled: schema.boolean({ defaultValue: true }),
    maxRecords: schema.maybe(
      schema.number({
        min: 1,
        validate: (value) => (Number.isInteger(value) ? undefined : 'must be an integer'),
      })
    ),
    window: schema.duration({
      defaultValue: '1m',
      min: '1s',
      validate: (value) =>
        Number.isFinite(value.asMilliseconds()) ? undefined : 'must be a valid duration',
    }),
  },
  {
    validate: (value) => {
      if (value.enabled && value.maxRecords === undefined) {
        return 'maxRecords is required when rateLimit.enabled is true';
      }
      return undefined;
    },
  }
);

/**
 * Config schema for validating the `loggers` key in {@link LoggerContextConfigType} or {@link LoggingConfigType}.
 *
 * @public
 */
export const loggerSchema = schema.object({
  appenders: schema.arrayOf(schema.string(), { defaultValue: [], maxSize: 25 }),
  name: schema.string(),
  level: levelSchema,
  filters: schema.oneOf([schema.literal(null), schema.arrayOf(metaFilterSchema, { maxSize: 10 })], {
    defaultValue: [],
  }),
  rateLimit: schema.maybe(rateLimitSchema),
});

export const config = {
  path: 'logging',
  schema: schema.object({
    appenders: schema.mapOf(schema.string(), Appenders.configSchema, {
      defaultValue: new Map<string, AppenderConfigType>(),
    }),
    loggers: schema.arrayOf(loggerSchema, {
      defaultValue: [],
      maxSize: 100,
    }),
    root: schema.object({
      appenders: schema.arrayOf(schema.string(), {
        defaultValue: [DEFAULT_APPENDER_NAME],
        minSize: 1,
        maxSize: 25,
      }),
      level: levelSchema,
      rateLimit: schema.maybe(rateLimitSchema),
    }),
    browser: browserConfig,
  }),
};

/** @internal */
export type LoggingConfigType = Pick<TypeOf<typeof config.schema>, 'loggers' | 'root'> & {
  appenders: Map<string, PluginAppenderConfigType>;
};

type LoggingConfigLoggerType = LoggingConfigType['loggers'][number];

const withDefaultFilters = (
  logger: LoggerConfigType
): LoggerConfigType & { filters: MetaFilterConfig[] | null } => ({
  ...logger,
  filters: logger.filters === undefined ? [] : logger.filters,
});

/** @internal */
export type LoggingConfigWithBrowserType = LoggingConfigType &
  Pick<TypeOf<typeof config.schema>, 'browser'>;

/**
 * Config schema for validating the inputs to the {@link LoggingServiceStart.configure} API.
 * See {@link LoggerContextConfigType}.
 *
 * @public
 */
export const loggerContextConfigSchema = schema.object({
  appenders: schema.mapOf(schema.string(), Appenders.configSchema, {
    defaultValue: new Map<string, AppenderConfigType>(),
  }),

  loggers: schema.arrayOf(loggerSchema, { defaultValue: [], maxSize: 100 }),
});

/** @public */
export type LoggerContextConfigType = TypeOf<typeof loggerContextConfigSchema>;

/**
 * Validates {@link LoggingServiceSetup.configure} inputs. Same as {@link loggerContextConfigSchema}
 * but accepts the plugin-only appender options (see {@link pluginAppendersSchema}).
 *
 * @internal
 */
export const loggerContextPluginConfigSchema = schema.object({
  appenders: schema.mapOf(schema.string(), pluginAppendersSchema, {
    defaultValue: new Map<string, PluginAppenderConfigType>(),
  }),

  loggers: schema.arrayOf(loggerSchema, { defaultValue: [], maxSize: 100 }),
});

/** @internal */
export type LoggerContextPluginConfigType = Pick<
  TypeOf<typeof loggerContextPluginConfigSchema>,
  'loggers'
> & {
  appenders: Map<string, PluginAppenderConfigType>;
};

/**
 * Describes the config used to fully setup logging subsystem.
 * @internal
 */
export class LoggingConfig {
  /**
   * Helper method that joins separate string context parts into single context string.
   * In case joined context is an empty string, `root` context name is returned.
   * @param contextParts List of the context parts (e.g. ['parent', 'child'].
   * @returns {string} Joined context string (e.g. 'parent.child').
   */
  public static getLoggerContext(contextParts: string[]) {
    return getLoggerContext(contextParts);
  }

  /**
   * Helper method that returns parent context for the specified one.
   * @param context Context to find parent for.
   * @returns Name of the parent context or `root` if the context is the top level one.
   */
  public static getParentLoggerContext(context: string) {
    return getParentLoggerContext(context);
  }

  /**
   * Map of the appender unique arbitrary key and its corresponding config.
   */
  public readonly appenders: Map<string, PluginAppenderConfigType> = new Map([
    [
      'default',
      {
        type: 'console',
        layout: { type: 'pattern', highlight: true },
      } as AppenderConfigType,
    ],
    [
      'console',
      {
        type: 'console',
        layout: { type: 'pattern', highlight: true },
      } as AppenderConfigType,
    ],
  ]);

  /**
   * Map of the logger unique arbitrary key (context) and its corresponding config.
   */
  public readonly loggers: Map<string, LoggerConfigType> = new Map();

  constructor(private readonly configType: LoggingConfigType) {
    this.fillAppendersConfig(configType);
    this.fillLoggersConfig(configType);
  }

  /**
   * Returns a new LoggingConfig that merges the existing config with the specified config.
   *
   * @remarks
   * Does not support merging the `root` config property.
   *
   * @param contextConfig
   */
  public extend(contextConfig: LoggerContextPluginConfigType) {
    // Use a Map to de-dupe any loggers for the same context. contextConfig overrides existing config,
    // but preserves an existing `rateLimit` (e.g. a YAML opt-out) when contextConfig omits it.
    const mergedLoggers = new Map<string, LoggingConfigLoggerType>(
      this.configType.loggers.map((l) => [l.name, l])
    );
    for (const logger of contextConfig.loggers) {
      const existing = mergedLoggers.get(logger.name);
      mergedLoggers.set(
        logger.name,
        logger.rateLimit === undefined && existing?.rateLimit !== undefined
          ? { ...logger, rateLimit: existing.rateLimit }
          : logger
      );
    }

    const mergedConfig: LoggingConfigType = {
      appenders: new Map([...this.configType.appenders, ...contextConfig.appenders]),
      loggers: [...mergedLoggers.values()],
      root: this.configType.root,
    };

    return new LoggingConfig(mergedConfig);
  }

  private fillAppendersConfig(loggingConfig: LoggingConfigType) {
    for (const [appenderKey, appenderSchema] of loggingConfig.appenders) {
      this.appenders.set(appenderKey, appenderSchema);
    }
  }

  private fillLoggersConfig(loggingConfig: LoggingConfigType) {
    // Include `root` logger into common logger list so that it can easily be a part
    // of the logger hierarchy and put all the loggers in map for easier retrieval.
    const loggers = [
      {
        name: ROOT_CONTEXT_NAME,
        filters: [] as LoggerConfigType['filters'],
        ...loggingConfig.root,
      },
      ...loggingConfig.loggers,
    ];

    const loggerConfigByContext = new Map(
      loggers.map((loggerConfig) => toTuple(loggerConfig.name, loggerConfig))
    );

    for (const [loggerContext, loggerConfig] of loggerConfigByContext) {
      // Ensure logger config only contains valid appenders.
      const unsupportedAppenderKey = loggerConfig.appenders.find(
        (appenderKey) => !this.appenders.has(appenderKey)
      );

      if (unsupportedAppenderKey) {
        throw new Error(
          `Logger "${loggerContext}" contains unsupported appender key "${unsupportedAppenderKey}".`
        );
      }

      const appenders = getAppenders(loggerConfig, loggerConfigByContext);
      const filters = getFilters(withDefaultFilters(loggerConfig), loggerConfigByContext);
      const rateLimit = getRateLimit(loggerConfig, loggerConfigByContext);

      // We expect `appenders` to never be empty at this point, since the `root` context config should always
      // have at least one appender that is enforced by the config schema validation.
      this.loggers.set(loggerContext, {
        ...withDefaultFilters(loggerConfig),
        appenders,
        filters,
        ...(rateLimit !== undefined ? { rateLimit } : {}),
      });
    }
  }
}

/**
 * Get appenders for logger config.
 *
 * If config for current context doesn't have any defined appenders inherit
 * appenders from the parent context config.
 */
function getAppenders(
  loggerConfig: LoggerConfigType,
  loggerConfigByContext: Map<string, LoggerConfigType>
) {
  let currentContext = loggerConfig.name;
  let appenders = loggerConfig.appenders;

  while (appenders.length === 0) {
    const parentContext = LoggingConfig.getParentLoggerContext(currentContext);

    const parentLogger = loggerConfigByContext.get(parentContext);
    if (parentLogger) {
      appenders = parentLogger.appenders;
    }

    currentContext = parentContext;
  }

  return appenders;
}

/**
 * Get filters for logger config.
 *
 * If config for current context doesn't define any filters inherit
 * filters from the parent context config. Set `filters: null` to opt out
 * of inherited filters without defining any of your own.
 */
function getFilters(
  loggerConfig: LoggerConfigType,
  loggerConfigByContext: Map<string, LoggerConfigType>
): MetaFilterConfig[] {
  if (loggerConfig.filters === null) {
    return [];
  }

  let currentContext = loggerConfig.name;
  let filters = loggerConfig.filters ?? [];

  while (filters.length === 0) {
    const parentContext = LoggingConfig.getParentLoggerContext(currentContext);
    if (parentContext === currentContext) {
      break;
    }

    const parentLogger = loggerConfigByContext.get(parentContext);
    if (parentLogger) {
      const parentFilters = parentLogger.filters === undefined ? [] : parentLogger.filters;
      if (parentFilters !== null) {
        filters = parentFilters;
      }
    }

    currentContext = parentContext;
  }

  return filters;
}

/**
 * Get rate limit config for logger config.
 *
 * If config for current context doesn't define `rateLimit`, inherit from the
 * nearest ancestor with `rateLimit` configured (including `{ enabled: false }`).
 */
function getRateLimit(
  loggerConfig: LoggerConfigType,
  loggerConfigByContext: Map<string, LoggerConfigType>
): LoggerRateLimitConfig | undefined {
  let currentContext = loggerConfig.name;
  let rateLimit = loggerConfig.rateLimit;

  while (rateLimit === undefined) {
    const parentContext = LoggingConfig.getParentLoggerContext(currentContext);
    if (parentContext === currentContext) {
      break;
    }

    const parentLogger = loggerConfigByContext.get(parentContext);
    if (parentLogger) {
      rateLimit = parentLogger.rateLimit;
    }

    currentContext = parentContext;
  }

  return rateLimit;
}
