/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';

import { scenarioTag } from './ids';
import type { KibanaClient } from './kibana_client';
import { isOk, scaffoldRequestError, type KibanaResult } from './kibana_client';
import { all } from './parallel';
import type { Scenario } from './types';

const PAGE_SIZE = 100;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const stringField = (value: unknown, key: string): string | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const field = value[key];
  return typeof field === 'string' ? field : undefined;
};

const numberField = (value: unknown, key: string): number | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const field = value[key];
  return typeof field === 'number' ? field : undefined;
};

const arrayField = (value: unknown, key: string): unknown[] => {
  if (!isRecord(value)) {
    return [];
  }
  const field = value[key];
  return Array.isArray(field) ? field : [];
};

const quoted = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const assertOk = (method: string, path: string, result: KibanaResult): void => {
  if (!isOk(result.status)) {
    throw scaffoldRequestError(method, path, result.status, result.data);
  }
};

const deleteIfPresent = async (client: KibanaClient, path: string): Promise<boolean> => {
  const result = await client.public('DELETE', path);
  if (result.status === 404) {
    return false;
  }
  assertOk('DELETE', path, result);
  return true;
};

const collectIds = async (
  fetchPage: (page: number) => Promise<{ ids: string[]; total: number; pageSize: number }>
): Promise<string[]> => {
  const ids = new Set<string>();
  for (let page = 1; page <= 100; page++) {
    const result = await fetchPage(page);
    for (const id of result.ids) {
      ids.add(id);
    }
    if (
      result.ids.length === 0 ||
      ids.size >= result.total ||
      result.ids.length < result.pageSize
    ) {
      break;
    }
  }
  return [...ids];
};

const deleteRules = async (client: KibanaClient, log: ToolingLog, tag: string): Promise<void> => {
  const filter = `metadata.tags:${quoted(tag)}`;
  const ids = await collectIds(async (page) => {
    const path = `/api/alerting/v2/rules?${new URLSearchParams({
      filter,
      page: String(page),
      per_page: String(PAGE_SIZE),
    })}`;
    const result = await client.public('GET', path);
    assertOk('GET', path, result);
    return {
      ids: arrayField(result.data, 'items').flatMap((rule) => {
        const id = stringField(rule, 'id');
        return id === undefined ? [] : [id];
      }),
      total: numberField(result.data, 'total') ?? 0,
      pageSize: PAGE_SIZE,
    };
  });

  await all(
    ids.map(async (id) => {
      const removed = await deleteIfPresent(client, `/api/alerting/v2/rules/${id}`);
      if (removed) {
        log.info(`Deleted alerting v2 rule ${id}`);
      }
    })
  );
};

/** Deletes the alerting v2 rules for one scenario. */
export const cleanupScenario = async (
  scenario: Scenario,
  client: KibanaClient,
  log: ToolingLog
): Promise<void> => {
  const tag = scenarioTag(scenario.name);
  log.info(`Cleaning up rules tagged ${tag}`);
  await deleteRules(client, log, tag);
};
