/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Environment variables the upgrade runner sets for the Playwright processes it starts. */
export const UPGRADE_PHASE_ENV = 'SCOUT_UPGRADE_PHASE';
export const UPGRADE_RUN_DIR_ENV = 'SCOUT_UPGRADE_RUN_DIR';

export const UPGRADE_PHASES = ['prepare', 'verify'] as const;
export type UpgradePhase = (typeof UPGRADE_PHASES)[number];

/** A scenario is a folder with exactly these two spec files. */
export const UPGRADE_PHASE_SPEC_FILES: Readonly<Record<UpgradePhase, string>> = {
  prepare: 'prepare.spec.ts',
  verify: 'verify.spec.ts',
};

/** Scenarios live under this folder of the owning plugin or package, so it maps to the `upgrade` server config set. */
export const UPGRADE_SCOUT_DIR_NAME = 'scout_upgrade';
export const UPGRADE_CONFIG_PATH_PATTERN = /\/test\/scout_upgrade\//;

export const UPGRADE_BASE_SERVER_CONFIG_SET = 'upgrade_base_8_19';
export const UPGRADE_TARGET_SERVER_CONFIG_SET = 'upgrade';
export const DEFAULT_UPGRADE_BASE_VERSION = '8.19.26';
