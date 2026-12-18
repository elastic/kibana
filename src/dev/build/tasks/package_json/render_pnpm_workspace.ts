/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Keep in sync with regenerate_pnpm_workspace.mjs, which owns this block.
const PACKAGES_START = '# START GENERATED PACKAGES';
const PACKAGES_END = '# END GENERATED PACKAGES';

/**
 * Derives the deps.pnpm-workspace.yaml written into the distributable build dir
 * from the repo's copy: we drop the generated `packages:` block and keep the
 * catalog and overrides. With no `packages:`, the build dir is its own workspace
 * root, so the in-build install resolves the same hoisted layout + pinned
 * overrides as the repo. Removed afterwards by CleanPackageManagerRelatedFiles.
 */
export function renderPnpmWorkspace(depsWorkspaceYaml: string): string {
  const re = new RegExp(`${PACKAGES_START}[\\s\\S]*?${PACKAGES_END}\\n*`);
  if (!re.test(depsWorkspaceYaml)) {
    throw new Error(
      `deps.pnpm-workspace.yaml is missing the "${PACKAGES_START} … ${PACKAGES_END}" markers`
    );
  }
  return `${depsWorkspaceYaml.replace(re, '').replace(/^\n+/, '').replace(/\n*$/, '')}\n`;
}
