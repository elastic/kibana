/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core-plugins-server';

const wikiConfigSchema = schema.object({
  /**
   * Governs Wiki end to end: the hydrate/optimize hooks on the investigator agent, the Wiki
   * HTTP routes, and the Wiki tab in the significant events app, which reads this flag through
   * the routes below.
   */
  enabled: schema.boolean({ defaultValue: true }),
});

const decisionTreesConfigSchema = schema.object({
  // Governs the decision-tree reinforcement agent end to end: the post-execution hook on the
  // investigator, the hydrate step that materializes trees into the sandbox, the agent's own
  // tools, the decision-tree AI index, and the Decision Trees tab in the significant events app.
  // Trees are edited in the sandbox, so this still requires sandbox at runtime. It does not
  // require wiki.enabled.
  enabled: schema.boolean({ defaultValue: true }),
});

const memoryConfigSchema = schema.object({
  // Governs Semantic Memory independently of Wiki: index ensure, hydrate/
  // optimize hooks on the deductive agent, and the matching managed workflows.
  enabled: schema.boolean({ defaultValue: true }),
});

const learningConfigSchema = schema.object({
  // Governs the investigator's post-run optimize hook (Wiki, Semantic Memory and decision-tree
  // reinforcement). Turn it off to read knowledge without changing it, as the evals do so every
  // example sees the same knowledge.
  enabled: schema.boolean({ defaultValue: true }),
});

const findingsRecorderConfigSchema = schema.object({
  // Governs the findings recorder: the cycle hook and the blocking final pass that write the
  // summary, severity, verdict, hypotheses and impact the investigator no longer records itself.
  // Turn it off to measure the investigator on its own, as the evals do.
  enabled: schema.boolean({ defaultValue: true }),
});

type IntentRouterStrategy = 'vector' | 'decision' | 'llm';

const intentRouterStrategySchema = schema.oneOf([
  schema.literal('vector'),
  schema.literal('decision'),
  schema.literal('llm'),
]);

const DEFAULT_INTENT_ROUTER_STRATEGIES: IntentRouterStrategy[] = ['vector', 'decision', 'llm'];

const intentRouterConfigSchema = schema.object({
  // The deciders the Slack intent router tries, in order. The first confident one wins and the
  // last one always decides. Default thresholds are placeholders until the intent routing evals
  // set them.
  strategies: schema.arrayOf(intentRouterStrategySchema, {
    minSize: 1,
    maxSize: 3,
    defaultValue: DEFAULT_INTENT_ROUTER_STRATEGIES,
  }),
  timeout_ms: schema.number({ defaultValue: 2000, min: 100, max: 30000 }),
  vector: schema.object({
    inference_id: schema.string({ defaultValue: '.jina-embeddings-v5-text-small' }),
    k: schema.number({ defaultValue: 10, min: 1, max: 50 }),
    min_score: schema.number({ defaultValue: 0.75, min: 0, max: 1 }),
    min_margin: schema.number({ defaultValue: 0.2, min: 0, max: 1 }),
  }),
  decision: schema.object({
    inference_id: schema.string({ defaultValue: '.jev-decision' }),
    min_confidence: schema.number({ defaultValue: 0.8, min: 0, max: 1 }),
  }),
  // The model comes from the `intentRouting` Nightshift model step. Its threshold only applies
  // when another decider follows it.
  llm: schema.object({
    min_confidence: schema.number({ defaultValue: 0.8, min: 0, max: 1 }),
  }),
});

const configSchema = schema.object({
  // Reserved: Core skips loading this plugin entirely when false.
  enabled: schema.boolean({ defaultValue: true }),
  wiki: wikiConfigSchema,
  decision_trees: decisionTreesConfigSchema,
  memory: memoryConfigSchema,
  learning: learningConfigSchema,
  findings_recorder: findingsRecorderConfigSchema,
  intent_router: intentRouterConfigSchema,
});

export type NightshiftInvestigationsConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<NightshiftInvestigationsConfig> = {
  schema: configSchema,
  // The former `sandbox.telemetry_*` settings: Elasticsearch is now a connector saved on the
  // investigator. Dropped with a warning so a stale kibana.yml does not stop Kibana from starting.
  deprecations: ({ renameFromRoot, unused }) => [
    // The feature was renamed from Cortex to Wiki. Deployments that still set the old key keep
    // working, so cluster configs do not have to change in lockstep with this plugin.
    renameFromRoot(
      'xpack.nightshift_investigations.cortex.enabled',
      'xpack.nightshift_investigations.wiki.enabled',
      { level: 'warning' }
    ),
    unused('sandbox', {
      level: 'warning',
      message:
        '"xpack.nightshift_investigations.sandbox" is no longer used. Save the Elasticsearch connector on the nightshift investigator agent instead.',
    }),
  ],
};
