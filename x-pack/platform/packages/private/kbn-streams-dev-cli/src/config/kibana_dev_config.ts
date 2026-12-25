/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { parse } from 'yaml';
import { getFlattenedObject } from '@kbn/std';
import { DISTRIBUTOR_URL, RECORDING_PROXY_URL } from './constants';
import type { DevSettings } from './settings';
import { getManagedOtlpUrl } from './settings';
import { getDistributorKibanaBundleDir } from './target_id';

/** A `kibana.dev.yml` setting the local deployment needs, and why. */
export interface RequiredKibanaSetting {
  key: string;
  value: string | boolean;
  reason: string;
  /** Another value that works for a purpose, and what to know while the setting holds it. */
  alternative?: { value: string | boolean; note: string };
}

export interface KibanaSettingStatus extends RequiredKibanaSetting {
  /** What `kibana.dev.yml` currently holds for the key, if anything. */
  actual?: unknown;
  satisfied: boolean;
  /** Set when the setting holds its alternative value, which also counts as satisfied. */
  alternativeNote?: string;
}

export const getKibanaDevConfigPath = (settings: DevSettings): string =>
  Path.join(settings.kibanaRepo, 'config', 'kibana.dev.yml');

/** The settings Kibana needs to talk to the local backend, with the values for this machine. */
export const getRequiredKibanaSettings = (
  settings: DevSettings,
  encryptionKeyDir: string
): RequiredKibanaSetting[] => {
  const bundle = getDistributorKibanaBundleDir(settings);
  return [
    {
      key: 'xpack.streams.canvas.enabled',
      value: true,
      reason: 'registers the saved objects the map is stored in',
    },
    {
      key: 'uiSettings.overrides.observability:streamsEnableCanvas',
      value: true,
      reason: 'turns on the unit APIs (they answer 404 without it)',
    },
    {
      key: 'xpack.streams.distributor.url',
      value: DISTRIBUTOR_URL,
      reason: 'where Kibana publishes units',
      alternative: {
        value: RECORDING_PROXY_URL,
        note:
          'Kibana publishes through the recording proxy, which only `record` runs, so publishing ' +
          `fails otherwise. When you are done recording, set it back to ${DISTRIBUTOR_URL} and restart Kibana.`,
      },
    },
    {
      key: 'xpack.streams.distributor.ssl.certificate',
      value: Path.join(bundle, 'client.crt'),
      reason: "Kibana's client certificate; its SAN names the project",
    },
    {
      key: 'xpack.streams.distributor.ssl.key',
      value: Path.join(bundle, 'client.key'),
      reason: 'key of that certificate',
    },
    {
      key: 'xpack.streams.distributor.ssl.certificateAuthorities',
      value: Path.join(bundle, 'ca.crt'),
      reason: "CA of the distributor's server certificate",
    },
    {
      key: 'xpack.streams.encryptionKey.path',
      value: encryptionKeyDir,
      reason: 'key Kibana seals unit credentials with',
    },
    {
      key: 'xpack.cloud.managed_otlp.url',
      value: getManagedOtlpUrl(settings),
      reason: 'base URL of the endpoints the map shows for managed sources',
    },
  ];
};

/**
 * Flattens a parsed `kibana.dev.yml` to dotted keys, so `a.b: 1` and `a: { b: 1 }` compare
 * equal. Keys under `uiSettings.overrides` contain a colon and are written in either form.
 */
export const flattenKibanaConfig = (config: unknown): Record<string, unknown> =>
  config && typeof config === 'object' ? getFlattenedObject(config as Record<string, unknown>) : {};

/** Compares the required settings with what a parsed `kibana.dev.yml` holds. */
export const compareKibanaSettings = (
  required: RequiredKibanaSetting[],
  config: unknown
): KibanaSettingStatus[] => {
  const flattened = flattenKibanaConfig(config);
  return required.map((setting) => {
    const actual = flattened[setting.key];
    if (isSameValue(actual, setting.value)) {
      return { ...setting, actual, satisfied: true };
    }
    const { alternative } = setting;
    if (alternative && isSameValue(actual, alternative.value)) {
      return { ...setting, actual, satisfied: true, alternativeNote: alternative.note };
    }
    return { ...setting, actual, satisfied: false };
  });
};

/** Reads `config/kibana.dev.yml` and reports which required settings it satisfies. */
export const checkKibanaDevConfig = (
  settings: DevSettings,
  encryptionKeyDir: string
): KibanaSettingStatus[] => {
  const configPath = getKibanaDevConfigPath(settings);
  const config = Fs.existsSync(configPath) ? parse(Fs.readFileSync(configPath, 'utf8')) : {};
  return compareKibanaSettings(getRequiredKibanaSettings(settings, encryptionKeyDir), config);
};

/** Renders settings as YAML lines ready to paste into `kibana.dev.yml`. */
export const formatKibanaSettings = (settingsToPrint: RequiredKibanaSetting[]): string =>
  settingsToPrint
    .map(({ key, value }) => {
      // A key with a colon must be quoted, or YAML reads it as a nested mapping.
      const yamlKey = key.includes(':') ? `'${key}'` : key;
      return `${yamlKey}: ${typeof value === 'string' ? JSON.stringify(value) : value}`;
    })
    .join('\n');

/** Paths compare case-insensitively, as macOS file systems do; everything else exactly. */
const isSameValue = (actual: unknown, expected: string | boolean): boolean => {
  // Kibana accepts one certificate authority or a list of them.
  if (Array.isArray(actual)) {
    return actual.some((item) => isSameValue(item, expected));
  }
  if (typeof expected === 'string' && typeof actual === 'string') {
    return Path.isAbsolute(expected)
      ? Path.normalize(actual).toLowerCase() === Path.normalize(expected).toLowerCase()
      : actual.replace(/\/+$/, '') === expected;
  }
  return actual === expected;
};
