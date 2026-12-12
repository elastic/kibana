/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { regenerateMoonProjects } from './cli/regenerate_moon_projects';
import {
  getAffectedMoonProjectsFromChangedFiles,
  getAffectedMoonJestTargets,
  getAffectedMoonVitestTargets,
  getMoonExecutablePath,
  normalizeRepoRelativePath,
  resolveMoonAffectedBase,
  ROOT_MOON_PROJECT_ID,
  summarizeAffectedMoonProjects,
} from './query_projects';
import { getMoonChangedFiles } from './query_changed_files';
import { runMoonTestConfigsCli, selectMoonTestConfigs } from './test_config_selection';

export {
  regenerateMoonProjects,
  getAffectedMoonProjectsFromChangedFiles,
  getAffectedMoonJestTargets,
  getAffectedMoonVitestTargets,
  getMoonChangedFiles,
  getMoonExecutablePath,
  normalizeRepoRelativePath,
  resolveMoonAffectedBase,
  ROOT_MOON_PROJECT_ID,
  summarizeAffectedMoonProjects,
  selectMoonTestConfigs,
  runMoonTestConfigsCli,
};
export type { MoonTestKind, MoonTestConfigProject } from './test_config_selection';
export type {
  MoonProject,
  MoonDownstreamMode,
  MoonAffectedBase,
  MoonAffectedProjectSummary,
} from './query_projects';
