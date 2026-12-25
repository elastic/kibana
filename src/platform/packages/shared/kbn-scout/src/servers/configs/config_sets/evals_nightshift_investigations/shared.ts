/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { parse, stringify } from 'yaml';
import type { ScoutServerConfig } from '../../../../types';

const exporterPrefix = '--telemetry.tracing.exporters=';
const TEMP_CONFIG_FILES_KEY = Symbol.for('kbn.nightshift.tempConfigFiles');

const getTempConfigFiles = (): Set<string> => {
  const store = globalThis as Record<symbol, Set<string> | undefined>;
  let files = store[TEMP_CONFIG_FILES_KEY];
  if (!files) {
    files = new Set<string>();
    store[TEMP_CONFIG_FILES_KEY] = files;
    process.once('exit', () => {
      for (const path of files!) {
        rmSync(path, { force: true });
      }
      files!.clear();
    });
  }
  return files;
};

const registerTempFileCleanup = (filePath: string) => {
  getTempConfigFiles().add(filePath);
};

const replaceEnvVars = (
  value: unknown,
  env: NodeJS.ProcessEnv
): { value: unknown; changed: boolean } => {
  if (typeof value === 'string') {
    let changed = false;
    const replaced = value.replace(
      /\$\{(\w+)(:(\w+))?\}/g,
      (_match, envVarName, _fullDefault, defaultValue) => {
        changed = true;
        const envVarValue = env[envVarName];
        if (envVarValue !== undefined) {
          return envVarValue;
        }
        if (defaultValue !== undefined) {
          return defaultValue;
        }
        throw new Error(`Unknown environment variable referenced in config : ${envVarName}`);
      }
    );
    return { value: replaced, changed };
  }

  if (Array.isArray(value)) {
    let changed = false;
    const items = value.map((item) => {
      const resolved = replaceEnvVars(item, env);
      changed = changed || resolved.changed;
      return resolved.value;
    });
    return { value: items, changed };
  }

  if (value !== null && typeof value === 'object') {
    let changed = false;
    const entries: Record<string, unknown> = {};
    for (const [key, entryVal] of Object.entries(value)) {
      const resolved = replaceEnvVars(entryVal, env);
      changed = changed || resolved.changed;
      entries[key] = resolved.value;
    }
    return { value: entries, changed };
  }

  return { value, changed: false };
};

/**
 * Resolves `${VAR}` / `${VAR:default}` placeholders from `env` into a private (`0600`) temp YAML
 * file so serverless Kibana (which does not expand env vars in YAML) receives concrete values
 * without exposing credentials in process arguments.
 */
const resolveYamlTemplateToTempFile = (templatePath: string, env: NodeJS.ProcessEnv): string => {
  const parsed = parse(readFileSync(templatePath, 'utf8'));
  const { value, changed } = replaceEnvVars(parsed, env);
  if (!changed) {
    return templatePath;
  }

  const content = stringify(value);
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 16);
  const dir = join(tmpdir(), `kbn-nightshift-config-${process.getuid?.() ?? 'user'}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = join(dir, `${hash}-${basename(templatePath)}`);
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  chmodSync(filePath, 0o600);
  registerTempFileCleanup(filePath);
  return filePath;
};

// Keep trace exporter credentials out of Kibana process arguments by writing them to a private
// (`0600`) temp YAML file rather than passing `--telemetry.tracing.exporters` in argv.
const withSafeTracing = (tracing: ScoutServerConfig): ScoutServerConfig => {
  const parentArgs = tracing.kbnTestServer.serverArgs;
  const exporters = parentArgs
    .find((arg) => arg.startsWith(exporterPrefix))
    ?.slice(exporterPrefix.length);
  const tracingConfigPath = resolveYamlTemplateToTempFile(join(__dirname, 'kibana.tracing.yml'), {
    ...process.env,
    NIGHTSHIFT_TRACING_EXPORTERS: exporters ?? '[]',
  });
  return {
    ...tracing,
    kbnTestServer: {
      ...tracing.kbnTestServer,
      serverArgs: [
        ...parentArgs.filter((arg) => !arg.startsWith(exporterPrefix)),
        `--config=${tracingConfigPath}`,
      ],
    },
  };
};

/**
 * The suite's knowledge switches: `NIGHTSHIFT_KNOWLEDGE` as validated by its scout hook, plus the
 * decision trees the hook turns on for the reinforcement micro-eval (`NIGHTSHIFT_DECISION_TREES`).
 * Every system is set explicitly, because decision trees default on and do not require Wiki.
 * Restored knowledge freezes learning so every example reads what the eval restored rather than
 * what earlier examples wrote. The reinforcement eval keeps learning on: its live mode waits on the
 * post-run hook that reinforces the trees.
 */
const knowledgeArgs = (): string[] => {
  const selected = new Set((process.env.NIGHTSHIFT_KNOWLEDGE ?? '').split(',').filter(Boolean));
  const reinforcement = process.env.NIGHTSHIFT_DECISION_TREES === 'true';
  return [
    `--xpack.nightshift_investigations.wiki.enabled=${selected.has('wiki')}`,
    `--xpack.nightshift_investigations.memory.enabled=${selected.has('memory')}`,
    `--xpack.nightshift_investigations.decision_trees.enabled=${
      selected.has('decision-trees') || reinforcement
    }`,
    ...(selected.size > 0 && !reinforcement
      ? ['--xpack.nightshift_investigations.learning.enabled=false']
      : []),
  ];
};

const createInvestigationConfig = (
  safeTracing: ScoutServerConfig,
  sandboxKibanaConfig: string
): ScoutServerConfig => {
  if (!existsSync(sandboxKibanaConfig)) {
    throw new Error(`SANDBOX_KIBANA_CONFIG references a missing file: ${sandboxKibanaConfig}`);
  }

  // The suite's connector set: preconfigured connectors the eval saves on the investigator.
  const connectorsConfig = process.env.NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG;
  if (connectorsConfig && !existsSync(connectorsConfig)) {
    throw new Error(
      `NIGHTSHIFT_CONNECTORS_KIBANA_CONFIG references a missing file: ${connectorsConfig}`
    );
  }

  const resolvedSandboxConfig = resolveYamlTemplateToTempFile(sandboxKibanaConfig, process.env);
  const resolvedConnectorsConfig = connectorsConfig
    ? resolveYamlTemplateToTempFile(connectorsConfig, process.env)
    : undefined;

  return {
    ...safeTracing,
    kbnTestServer: {
      ...safeTracing.kbnTestServer,
      serverArgs: [
        ...safeTracing.kbnTestServer.serverArgs,
        // Allow sixteen investigation workflows plus five background tasks.
        '--xpack.task_manager.capacity=21',
        // A judge's or ORCA report writer's /internal/inference/prompt call over a long trajectory
        // can outlast the 120 s default, and a dropped socket leaves the run unscored.
        '--server.socketTimeout=900000',
        '--xpack.nightshift_investigations.enabled=true',
        // Investigations only run as the Nightshift agent service account.
        '--xpack.security.serviceAccounts.enabled=true',
        '--xpack.agenticInvestigations.enabled=true',
        '--xpack.proposals.enabled=true',
        '--feature_flags.overrides.nightshift.enabled=true',
        // The suite judges investigations offline; online evals would run its judges again on every one.
        '--feature_flags.overrides.nightshift.onlineEvals.paused=true',
        ...knowledgeArgs(),
        '--xpack.nightshift_investigations.findings_recorder.enabled=false',
        `--config=${resolvedSandboxConfig}`,
        ...(resolvedConnectorsConfig ? [`--config=${resolvedConnectorsConfig}`] : []),
        '--uiSettings.overrides.workflows:ui:enabled=true',
        '--uiSettings.overrides.workflows:aiAgent:enabled=true',
        // The tracing config set already lifts the content redaction settings.
        '--uiSettings.overrides.agentBuilder:tracing:enabled=true',
        '--uiSettings.overrides.agentBuilder:tracing:includeUserData=true',
      ],
    },
  };
};

/**
 * Enables the investigation engine and its sandbox connection on top of an `evals_tracing` config.
 * The suite's scout hook exports SANDBOX_KIBANA_CONFIG (and the SANDBOX_* credentials it reads) only
 * when sandbox credentials are configured; without it only tracing is configured.
 */
export const withNightshiftInvestigations = (tracing: ScoutServerConfig): ScoutServerConfig => {
  const safeTracing = withSafeTracing(tracing);
  const sandboxKibanaConfig = process.env.SANDBOX_KIBANA_CONFIG;
  return sandboxKibanaConfig
    ? createInvestigationConfig(safeTracing, sandboxKibanaConfig)
    : safeTracing;
};
