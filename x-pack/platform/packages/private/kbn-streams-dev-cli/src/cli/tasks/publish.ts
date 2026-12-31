/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { createFailError, createFlagError } from '@kbn/dev-cli-errors';
import type { StreamsUnit } from '@kbn/streams-schema';
import { UNIT_ID } from '../../config/constants';
import { getManagedOtlpUrl } from '../../config/settings';
import type { DevEnvironment } from '../../lib/environment';
import { getPlatformContext } from '../../lib/environment';
import { waitForUnitReady } from '../../lib/platform';
import {
  getSourceEndpoint,
  listSignalUrls,
  listTrafficSources,
  pruneSourceKeyCache,
} from '../../lib/traffic';
import { loadUnitFile } from '../../lib/units/load_unit';
import { publishUnit } from '../../lib/units/publish_unit';
import {
  DEFAULT_TEMPLATE_ID,
  UNIT_TEMPLATES,
  findUnitTemplate,
  getUnitTemplatePath,
} from '../../lib/units/unit_templates';

/** Which unit to publish: a named template or a file of the developer's own. */
export interface PublishOptions {
  template?: string;
  configPath?: string;
}

const resolveUnitPath = ({ template, configPath }: PublishOptions): string => {
  if (template && configPath) {
    throw createFlagError('Pass --template or --config, not both.');
  }
  if (configPath) {
    return Path.resolve(configPath);
  }
  const id = template ?? DEFAULT_TEMPLATE_ID;
  if (!findUnitTemplate(id)) {
    throw createFlagError(
      `--template "${id}" is not one of ${UNIT_TEMPLATES.map((entry) => entry.id).join(', ')}`
    );
  }
  return getUnitTemplatePath(id);
};

/** A unit file that was found, read and validated, ready to publish. */
export interface UnitToPublish {
  path: string;
  unit: StreamsUnit.Configuration;
}

/** Reads the unit the flags name, failing on a wrong flag or file before anything is changed. */
export const readUnitToPublish = (options: PublishOptions): UnitToPublish => {
  const path = resolveUnitPath(options);
  return { path, unit: loadUnitFile(path) };
};

/** A path as short as it can be read: relative inside the working directory, absolute outside. */
const describePath = (path: string): string => {
  const relative = Path.relative(process.cwd(), path);
  return relative && !relative.startsWith('..') ? relative : path;
};

/**
 * Publishes a unit through Kibana and waits for the controller to roll out its collector,
 * so that traffic sent right after is not lost to a pipeline that is still starting.
 */
export const runPublish = async (
  environment: DevEnvironment,
  { path: unitPath, unit }: UnitToPublish
): Promise<StreamsUnit.Configuration> => {
  const { settings, kibana, state, log } = environment;

  const availability = await kibana.getAvailability();
  if (availability === 'unauthorized') {
    throw createFailError(
      `Kibana on ${settings.kibana.url} refused user ${kibana.credentials.username}. ` +
        'Check --username and --password.'
    );
  }
  if (availability === 'unreachable') {
    throw createFailError(
      `Kibana does not answer on ${settings.kibana.url}. Run \`status\` to see what to start.`
    );
  }

  log.info(`Publishing ${describePath(unitPath)} through Kibana…`);
  await publishUnit(unit, { kibana, log });
  pruneSourceKeyCache(
    state,
    unit.sources.map(({ id }) => id)
  );

  log.info('Waiting for the controller to roll out the unit…');
  await waitForUnitReady(getPlatformContext(environment));

  log.success(
    `Unit "${UNIT_ID}" is live: ${settings.kibana.url}/app/streams/v2/unit/${UNIT_ID}/map`
  );
  for (const source of listTrafficSources(unit)) {
    const endpoint = getSourceEndpoint(getManagedOtlpUrl(settings), source);
    for (const url of listSignalUrls(endpoint, source.signals)) {
      log.info(`  source ${source.id}: ${url}`);
    }
  }
  return unit;
};
