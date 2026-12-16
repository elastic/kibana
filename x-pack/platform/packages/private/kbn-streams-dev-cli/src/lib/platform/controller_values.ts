/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { setTimeout as sleep } from 'timers/promises';
import { isMap, isSeq, parseDocument } from 'yaml';
import type { Document } from 'yaml';
import { createFailError } from '@kbn/dev-cli-errors';
import { NAMESPACES } from '../../config/constants';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

const CONTROLLER_DEPLOYMENT = 'streams-controller';
const INDEX_COLLECTOR_USER = 'motel-index-collector';
const URL_FORMAT_PATH = ['config', 'processing', 'elasticsearch_url_format'];
const ACLS_PATH = ['config', 'routing', 'acls'];
const IMAGE_TAG_PATH = ['config', 'processing', 'image', 'tag'];
const ROLLOUT_POLL_MS = 2000;
const ROLLOUT_ATTEMPTS = 90;

/** `%s` is replaced by the project id; the host is the local Elasticsearch proxy. */
export const ELASTICSEARCH_URL_FORMAT = `http://%s.${NAMESPACES.elasticsearch}.svc.cluster.local:9200`;

/** The Elasticsearch URL every in-cluster component uses for a project. */
export const getInClusterElasticsearchUrl = (targetId: string): string =>
  ELASTICSEARCH_URL_FORMAT.replace('%s', targetId);

/**
 * Lets the index collector read the project's metrics topic. On ECP its own controller
 * manages this ACL; locally the Streams controller is the only thing managing Kafka ACLs.
 */
const INDEX_COLLECTOR_ACL = {
  user: INDEX_COLLECTOR_USER,
  permissions: [
    {
      resource: 'topic',
      name: 'motel.events.metrics.{targetID}',
      operations: ['read', 'describe'],
    },
    { resource: 'group', name: INDEX_COLLECTOR_USER, operations: ['read', 'describe'] },
  ],
};

/**
 * Adds the two settings a local deployment needs to a parsed `dev/values.yaml`, leaving
 * every other key, comment and formatting choice alone. Returns whether anything changed.
 */
export const applyLocalValues = (document: Document): boolean => {
  let changed = false;

  if (document.getIn(URL_FORMAT_PATH) !== ELASTICSEARCH_URL_FORMAT) {
    document.setIn(URL_FORMAT_PATH, ELASTICSEARCH_URL_FORMAT);
    changed = true;
  }

  if (findIndexCollectorAcl(document) === -1) {
    const acls = document.getIn(ACLS_PATH);
    if (isSeq(acls)) {
      acls.add(document.createNode(INDEX_COLLECTOR_ACL));
    } else {
      document.setIn(ACLS_PATH, document.createNode([INDEX_COLLECTOR_ACL]));
    }
    changed = true;
  }

  return changed;
};

/** Removes exactly what `applyLocalValues` added. Returns whether anything changed. */
export const removeLocalValues = (document: Document): boolean => {
  let changed = false;

  if (document.getIn(URL_FORMAT_PATH) === ELASTICSEARCH_URL_FORMAT) {
    document.deleteIn(URL_FORMAT_PATH);
    changed = true;
  }

  const aclIndex = findIndexCollectorAcl(document);
  if (aclIndex !== -1) {
    document.deleteIn([...ACLS_PATH, aclIndex]);
    changed = true;
  }

  return changed;
};

/**
 * Serializes without the reformatting the YAML library does by default (re-wrapping long
 * lines, padding `[a, b]`), so the diff of the file shows only what the CLI changed.
 */
export const serializeValues = (document: Document): string =>
  document.toString({ lineWidth: 0, flowCollectionPadding: false });

const findIndexCollectorAcl = (document: Document): number => {
  const acls = document.getIn(ACLS_PATH);
  if (!isSeq(acls)) {
    return -1;
  }
  return acls.items.findIndex((item) => isMap(item) && item.get('user') === INDEX_COLLECTOR_USER);
};

/**
 * The controller's Tilt setup deploys it with `dev/values.yaml`, and Tilt has no way to layer
 * a second values file on top. So the CLI edits that file, which Tilt notices and redeploys.
 * The edit is the controller's own configuration surface, set to local values: the address of
 * Elasticsearch, and one Kafka ACL.
 */
export const createControllerValues = (context: PlatformContext): PlatformComponent => {
  const { settings, kubectl, log } = context;
  const valuesPath = Path.join(settings.repos.controller, 'dev', 'values.yaml');

  const readDocument = (): Document => {
    if (!Fs.existsSync(valuesPath)) {
      throw createFailError(
        `${valuesPath} does not exist. Is --controller-repo the streams-controller checkout?`
      );
    }
    return parseDocument(Fs.readFileSync(valuesPath, 'utf8'));
  };

  const writeDocument = (document: Document): void =>
    Fs.writeFileSync(valuesPath, serializeValues(document));

  /** The config the running controller was started with, from the ConfigMap it mounts. */
  const readDeployedConfig = async (): Promise<string | undefined> => {
    const deployment = await kubectl.get({
      kind: 'deployment',
      name: CONTROLLER_DEPLOYMENT,
      namespace: NAMESPACES.controller,
    });
    const volumes = (deployment?.spec?.template as PodTemplate | undefined)?.spec?.volumes ?? [];
    const configMapName = volumes.find(({ name }) => name === 'config')?.configMap?.name;
    if (!configMapName) {
      return undefined;
    }
    const configMap = await kubectl.get({
      kind: 'configmap',
      name: configMapName,
      namespace: NAMESPACES.controller,
    });
    return configMap?.data?.['config.yaml'];
  };

  const isDeployed = async (): Promise<boolean> => {
    const config = await readDeployedConfig();
    return (
      config !== undefined &&
      config.includes(ELASTICSEARCH_URL_FORMAT) &&
      config.includes(INDEX_COLLECTOR_USER)
    );
  };

  return {
    name: 'controller values',

    async ensure() {
      const document = readDocument();
      if (applyLocalValues(document)) {
        writeDocument(document);
        log.info(`Updated ${valuesPath} (local only: do not commit it)`);
      }

      if (await isDeployed()) {
        return;
      }
      log.info('Waiting for Tilt to redeploy the controller with the new values');
      for (let attempt = 0; attempt < ROLLOUT_ATTEMPTS; attempt++) {
        if (await isDeployed()) {
          await kubectl.waitForRollout(CONTROLLER_DEPLOYMENT, NAMESPACES.controller);
          return;
        }
        await sleep(ROLLOUT_POLL_MS);
      }
      throw createFailError(
        `The controller was not redeployed with ${valuesPath}. Is its Tilt running?\n` +
          `  cd ${settings.repos.controller} && tilt up --context ${kubectl.context} --port 10351`
      );
    },

    async check(): Promise<CheckResult> {
      const label = 'Controller configured for local Elasticsearch';
      if (!(await isDeployed())) {
        return { state: 'missing', label, fix: 'run `setup`' };
      }

      // Without a pin the controller runs the collector image built from the transpiler
      // commit it compiles with. `streams_full_dev.sh` used to pin one, which goes stale.
      const pinnedTag = Fs.existsSync(valuesPath)
        ? readDocument().getIn(IMAGE_TAG_PATH)
        : undefined;
      if (pinnedTag !== undefined) {
        return {
          state: 'warning',
          label,
          detail: `${valuesPath} pins the unit collector image to ${String(pinnedTag)}`,
          fix: 'remove config.processing.image.tag there, unless you pinned it on purpose',
        };
      }
      return { state: 'ok', label, detail: `STREAMS_ES_ENDPOINT ${ELASTICSEARCH_URL_FORMAT}` };
    },

    async remove() {
      if (!Fs.existsSync(valuesPath)) {
        return;
      }
      const document = readDocument();
      if (removeLocalValues(document)) {
        writeDocument(document);
        log.info(`Restored ${valuesPath}`);
      }
    },
  };
};

interface PodTemplate {
  spec?: { volumes?: Array<{ name: string; configMap?: { name: string } }> };
}
