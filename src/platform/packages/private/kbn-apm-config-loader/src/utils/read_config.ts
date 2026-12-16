/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { parse } from 'yaml';

import { set } from '@kbn/safer-lodash-set';
import { ensureDeepObject } from '@kbn/std';
import { isPlainObject } from 'lodash';

const readYaml = (path: string) => {
  try {
    return parse(readFileSync(path, 'utf8'));
  } catch (e) {
    /* tslint:disable:no-empty */
  }
};

function replaceEnvVarRefs(val: string) {
  return val.replace(/\$\{(\w+)\}/g, (match, envVarName) => {
    const envVarValue = process.env[envVarName];
    if (envVarValue !== undefined) {
      return envVarValue;
    }

    throw new Error(`Unknown environment variable referenced in config : ${envVarName}`);
  });
}

export interface GetConfigFromFilesOptions {
  expandEnvVars?: boolean;
}

const isServerlessConfig = (parsedYamls: readonly unknown[]): boolean => {
  let serverless: unknown;
  for (const yaml of parsedYamls) {
    if (
      typeof yaml === 'object' &&
      yaml !== null &&
      isPlainObject(yaml) &&
      Object.prototype.hasOwnProperty.call(yaml, 'serverless') &&
      'serverless' in yaml
    ) {
      serverless = yaml.serverless;
    }
  }
  return Boolean(serverless);
};

function merge(target: Record<string, any>, value: any, expandEnvVars: boolean, key?: string) {
  if ((isPlainObject(value) || Array.isArray(value)) && Object.keys(value).length > 0) {
    for (const [subKey, subVal] of Object.entries(value)) {
      merge(target, subVal, expandEnvVars, key ? `${key}.${subKey}` : subKey);
    }
  } else if (key !== undefined) {
    set(
      target,
      key,
      typeof value === 'string' && expandEnvVars ? replaceEnvVarRefs(value) : value
    );
  }

  return target;
}

/** @internal */
export const getConfigFromFiles = (
  configFiles: readonly string[],
  options?: GetConfigFromFilesOptions
): Record<string, any> => {
  const parsedYamls = configFiles.map(readYaml).filter((yaml) => yaml != null);
  const expandEnvVars = options?.expandEnvVars ?? !isServerlessConfig(parsedYamls);
  let mergedYaml: Record<string, any> = {};

  for (const yaml of parsedYamls) {
    mergedYaml = merge(mergedYaml, yaml, expandEnvVars);
  }

  return ensureDeepObject(mergedYaml);
};
