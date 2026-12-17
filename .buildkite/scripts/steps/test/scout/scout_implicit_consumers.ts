/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * TEMPORARY overlay for Scout selective testing.
 *
 * The static @kbn/ dependency graph (kibana.jsonc + tsconfig kbn_references)
 * cannot model runtime registry coupling — e.g. ML registers actions into the
 * uiActions registry that Dashboard renders at run time, with no static import
 * edge between them. ML-only changes therefore do not mark Dashboard's Scout
 * tests as affected and registration races slip through.
 *
 * This overlay augments the affected-modules set with a small allowlist of
 * (patterns -> consumer @kbn/ IDs) entries when the corresponding publisher
 * files change.
 */

import minimatch from 'minimatch';
import { filterIgnoredFiles } from '../../../../pipeline-utils/affected-packages/utils.ts';
import type { ScoutLog } from './scout_log.ts';
import { SCOUT_MODULE_GRAPH_IGNORE } from './scout_module_graph_ignore.ts';

interface ImplicitConsumerRule {
  reason: string;
  patterns: readonly string[];
  consumers: readonly string[];
}

const IMPLICIT_REGISTRY_CONSUMERS: readonly ImplicitConsumerRule[] = [
  {
    reason: 'Runtime registry coupling not captured by static @kbn/ references.',
    patterns: [
      '**/plugins/**/public/embeddables/**/*.{ts,tsx}',
      '**/plugins/**/public/embeddable/**/*.{ts,tsx}',
      '**/plugins/**/public/react_embeddable/**/*.{ts,tsx}',
      '**/plugins/**/public/apps/embeddables/**/*.{ts,tsx}',
      '**/plugins/**/public/ui_actions/**/*.{ts,tsx}',
      '**/plugins/**/public/trigger_actions/**/*.{ts,tsx}',
      '**/plugins/**/public/**/actions/register*.{ts,tsx}',
    ],
    consumers: [
      '@kbn/dashboard-plugin',
      '@kbn/embeddable-plugin',
      '@kbn/canvas-plugin',
      '@kbn/lens-plugin',
    ],
  },
  {
    reason:
      'Workflow triggers are registered into workflows_extensions at runtime. Changes to these files would not select the trigger-approval tests by default.',
    patterns: [
      '**/common/triggers/**/*.{ts,tsx}',
      '**/common/workflows/triggers/**/*.{ts,tsx}',
      '**/common/workflow/triggers/**/*.{ts,tsx}',
      '**/server/triggers/**/*.{ts,tsx}',
      '**/server/workflows/triggers/**/*.{ts,tsx}',
      '**/server/workflow/triggers/**/*.{ts,tsx}',
      '**/public/triggers/**/*.{ts,tsx}',
      '**/public/workflows/triggers/**/*.{ts,tsx}',
      '**/public/workflow/triggers/**/*.{ts,tsx}',
      '**/workflow_extensions/**/*.{ts,tsx}',
      '**/register_trigger_definitions.ts',
      // workflows_management publishes every connector spec event as a trigger, and the event
      // payload schemas it hashes come from connector topics. Neither package follows the path
      // conventions above, and neither is upstream of workflows_extensions in the static graph.
      '**/kbn-connector-specs/**/*.ts',
      '**/kbn-connector-topics/**/*.ts',
    ],
    consumers: ['@kbn/workflows-extensions'],
  },
  {
    reason:
      'Custom workflow steps are defined and registered into workflows_extensions at runtime, from files without a common path convention. Changes to these files would not select the step registration tests by default.',
    patterns: ['**/*.{ts,tsx}'],
    // Matching the added and removed lines, not only the current content, also catches deleted
    // step files and removed registrations: the changes that leave a step registered on one side.
    // Known gap: removing a call to a plugin helper that registers its steps (for example
    // `registerCaseWorkflowSteps(...)`) is not caught, because that line doesn't name the step API.
    contentPattern:
      'registerStepDefinition|createServerStepDefinition|createPollServerStepDefinition|createPublicStepDefinition|CommonStepDefinition',
    consumers: ['@kbn/workflows-extensions'],
  },
  {
    reason:
      'Saved object types are registered into core at runtime. Changes to their mappings would not select the saved objects field count capture in the core Scout API tests by default.',
    // Mappings often live in their own files next to the type definition, without naming the
    // saved objects API.
    patterns: ['**/server/**/*saved_object*/**/*.ts', '**/server/**/*saved_object*.ts'],
    consumers: ['@kbn/core'],
  },
  {
    reason:
      'Saved object types are registered into core at runtime, from files without a common path convention. Changes to these files would not select the saved objects field count capture in the core Scout API tests by default.',
    patterns: ['**/*.ts'],
    // `registerType` on its own is not specific to saved objects: alerting registers rule types,
    // actions registers connector types, and agent_builder registers attachment types with the
    // same method name. Those are high-churn plugins, so the receiver is matched too. It is
    // spelled loosely because the setup contract is bound under several names, `savedObjects`,
    // `savedObjectsSetup` and `encryptedSavedObjects`.
    contentPattern:
      'SavedObjectsType|[sS]avedObjects[A-Za-z]*\\.registerType|addedMappings|mappings_addition',
    consumers: ['@kbn/core'],
  },
];

/**
 * Augment an affected-modules set with consumer @kbn/ IDs whose registries are
 * touched by `changedFiles`. Files in SCOUT_MODULE_GRAPH_IGNORE (docs, Jest
 * tests) never trigger consumers. Returns a new Set; never removes entries and
 * never disables selective testing.
 */
export function expandWithImplicitConsumers(
  affected: ReadonlySet<string>,
  changedFiles: readonly string[],
  log: ScoutLog
): Set<string> {
  const expanded = new Set(affected);
  const relevantFiles = filterIgnoredFiles([...changedFiles], SCOUT_MODULE_GRAPH_IGNORE);

  for (const rule of IMPLICIT_REGISTRY_CONSUMERS) {
    const trigger = relevantFiles.find((file) =>
      rule.patterns.some((pattern) => minimatch(file, pattern, { dot: true }))
    );
    if (!trigger) continue;

    const added = rule.consumers.filter((id) => !expanded.has(id));
    if (added.length === 0) continue;

    for (const id of added) expanded.add(id);
    log.info(
      `Implicit consumers added: ${added.join(', ')} (triggered by '${trigger}' — ${rule.reason})`
    );
  }

  return expanded;
}
