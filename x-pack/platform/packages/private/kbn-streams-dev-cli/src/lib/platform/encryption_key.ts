/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import { createFailError } from '@kbn/dev-cli-errors';
import {
  CURRENT_KID_FILE,
  ENCRYPTION_KEY_FILE_PREFIX,
  ENCRYPTION_KEY_SECRET,
  projectNamespace,
} from '../../config/constants';
import type { KubeObject } from '../kubernetes/kubectl';
import type { CheckResult, PlatformComponent, PlatformContext } from './types';

const KEY_DIR = 'encryption_key';
const KID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_LENGTH_BYTES = 32;

/** The files Kibana expects in `xpack.streams.encryptionKey.path`. */
export interface EncryptionKeyFiles {
  currentKid: string;
  /** Key bytes by kid. */
  keys: Map<string, Buffer>;
}

/**
 * Reads the project's encryption key out of its Secret. A Secret without `current-kid` is
 * accepted when it holds exactly one key, which is how the controller's dev Secret looks:
 * there is then no doubt which key is current.
 */
export const readEncryptionKeySecret = (secret: KubeObject): EncryptionKeyFiles => {
  const data = secret.data ?? {};
  const keys = new Map<string, Buffer>();
  for (const [file, encoded] of Object.entries(data)) {
    if (file.startsWith(ENCRYPTION_KEY_FILE_PREFIX)) {
      keys.set(file.slice(ENCRYPTION_KEY_FILE_PREFIX.length), Buffer.from(encoded, 'base64'));
    }
  }

  const declaredKid = data[CURRENT_KID_FILE]
    ? Buffer.from(data[CURRENT_KID_FILE], 'base64').toString('utf8').trim()
    : undefined;
  const currentKid = declaredKid ?? (keys.size === 1 ? [...keys.keys()][0] : undefined);

  if (!currentKid || !KID_PATTERN.test(currentKid)) {
    throw new Error(
      `the Secret does not say which key is current (no valid ${CURRENT_KID_FILE}, and ${keys.size} keys)`
    );
  }
  const currentKey = keys.get(currentKid);
  if (!currentKey || currentKey.length !== KEY_LENGTH_BYTES) {
    throw new Error(`key "${currentKid}" is missing or is not ${KEY_LENGTH_BYTES} bytes`);
  }
  return { currentKid, keys };
};

/**
 * Gives Kibana the key the unit collectors decrypt with.
 *
 * Kibana seals every credential of a unit with the project's encryption key, and the unit
 * collector unseals them with the same key. On ECP both mount the `streams-encryption-key`
 * Secret the project controller creates. Locally Kibana runs on the host and cannot mount a
 * Secret, so this mirrors the Secret into a directory for `xpack.streams.encryptionKey.path`.
 * The Secret stays the source of truth; the CLI never writes to it.
 */
export const createEncryptionKey = (context: PlatformContext): PlatformComponent => {
  const { targetId, kubectl, state, log } = context;
  const namespace = projectNamespace(targetId);
  const secretRef = { kind: 'secret', name: ENCRYPTION_KEY_SECRET, namespace };

  const readSecret = async (): Promise<EncryptionKeyFiles> => {
    const secret = await kubectl.get(secretRef);
    if (!secret) {
      throw createFailError(
        `No ${ENCRYPTION_KEY_SECRET} Secret in ${namespace}. The controller's Tilt creates it: is it running?`
      );
    }
    try {
      return readEncryptionKeySecret(secret);
    } catch (error) {
      throw createFailError(`${namespace}/${ENCRYPTION_KEY_SECRET}: ${(error as Error).message}`);
    }
  };

  const readMirroredKid = (): string | undefined =>
    state.read(`${KEY_DIR}/${CURRENT_KID_FILE}`)?.trim();

  return {
    name: 'encryption key',

    async ensure() {
      const { currentKid, keys } = await readSecret();
      const previousKid = readMirroredKid();

      state.resetDir(KEY_DIR);
      for (const [kid, key] of keys) {
        state.write(`${KEY_DIR}/${ENCRYPTION_KEY_FILE_PREFIX}${kid}`, key);
      }
      state.write(`${KEY_DIR}/${CURRENT_KID_FILE}`, currentKid);

      if (previousKid && previousKid !== currentKid) {
        log.warning(
          `The project's encryption key changed (${previousKid} -> ${currentKid}). ` +
            `Restart Kibana so it seals with the new key, then publish the unit again.`
        );
      }
    },

    async check(): Promise<CheckResult> {
      const label = 'Encryption key mirrored for Kibana';
      const mirroredKid = readMirroredKid();
      if (!mirroredKid) {
        return { state: 'missing', label, fix: 'run `setup`' };
      }
      try {
        const { currentKid } = await readSecret();
        if (currentKid !== mirroredKid) {
          return {
            state: 'warning',
            label,
            detail: `the cluster's key is ${currentKid}, the mirrored one is ${mirroredKid}`,
            fix: 'run `setup`, then restart Kibana',
          };
        }
      } catch (error) {
        return { state: 'missing', label, detail: (error as Error).message };
      }
      return { state: 'ok', label, detail: `${getEncryptionKeyDir(context)} (kid ${mirroredKid})` };
    },

    async remove() {
      state.remove(KEY_DIR);
    },
  };
};

/** The directory to put in `xpack.streams.encryptionKey.path`. */
export const getEncryptionKeyDir = ({ state }: Pick<PlatformContext, 'state'>): string =>
  state.pathOf(KEY_DIR);

/** Whether the mirrored key directory exists, for the Kibana configuration check. */
export const hasEncryptionKeyDir = (context: Pick<PlatformContext, 'state'>): boolean =>
  Fs.existsSync(getEncryptionKeyDir(context));
