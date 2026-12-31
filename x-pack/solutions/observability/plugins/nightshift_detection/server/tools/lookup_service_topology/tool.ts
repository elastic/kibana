/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition, ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import type {
  DependencyCoverage,
  DependencyEdgeKind,
  DependencyGraph,
} from '../../../common/dependency_map';
import { DEPENDENCY_MAP_SETTINGS, joinKey } from '../../lib/dependency_map/constants';
import { GROUNDING_BOUNDS } from '../../lib/grounding/grounding_limits';
import { getNamedSourceIds } from '../../lib/grounding/scope/resolve_scope';
import type { DetectionCaseBuilder } from '../../lib/triager_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const LOOKUP_SERVICE_TOPOLOGY_TOOL_ID = 'platform.nightshift.lookup_service_topology';

export const READ_DEPENDENCIES_MAX_NAME_LENGTH = 256;
/** Names one call may ask for: enough for the services of a failing path. */
export const READ_DEPENDENCIES_MAX_NAMES = 10;
/** The names' own edges; a wider read is a deliberate second call. */
const DEFAULT_DEPTH = 1;
/** Least complete first: the result claims no more than its weakest read. */
const COVERAGES: readonly DependencyCoverage[] = ['unavailable', 'partial', 'complete'];

/**
 * What the agent passes: every name it needs from one source's map, so the cases of a batch that
 * share the source share the call. A name that matches nothing has no edges, never a throw.
 */
export const readDependenciesInputSchema = lazySchema(() =>
  z.strictObject({
    source_id: z
      .string()
      .min(1)
      .max(GROUNDING_BOUNDS.max_name_length)
      .describe(
        'Source ID from an attached case or event member. Pass source_id, names and depth at the top level.'
      ),
    names: z
      .array(z.string().trim().min(1).max(READ_DEPENDENCIES_MAX_NAME_LENGTH))
      .min(1)
      .max(READ_DEPENDENCIES_MAX_NAMES)
      .describe('Exact service or feature names from rows or an earlier lookup, all in one call.'),
    depth: z
      .number()
      .int()
      .min(1)
      .max(DEPENDENCY_MAP_SETTINGS.max_graph_depth)
      .default(DEFAULT_DEPTH)
      .describe('Hops to follow from each name. Raise it only to find a path between names.'),
  })
);

export type ReadDependenciesInput = z.infer<typeof readDependenciesInputSchema>;

/**
 * The edges around the names, each once, bounded by the map neighborhood and the result budget.
 * `unknown_source` when no attached case names the source.
 */
export type ReadDependenciesToolResult =
  | {
      status: 'read';
      source_id: string;
      coverage: DependencyCoverage;
      /** `in_topology`: a service node has exactly this name; `null` when the map cannot say. */
      names: Array<{ name: string; in_topology: boolean | null }>;
      /** `from` depends on `to`. */
      edges: Array<{ from: string; to: string; kind: DependencyEdgeKind }>;
      /**
       * Upper bound on the edges left out around any name: it sums the cuts per name, so an edge
       * also returned for another name is counted too. Above zero, the list may be incomplete.
       */
      omitted_edges: number;
    }
  | { status: 'unknown_source'; source_id: string };

const toResult = (data: ReadDependenciesToolResult) => ({
  results: [{ type: ToolResultType.other, data }],
});

const toWeakestCoverage = (graphs: readonly DependencyGraph[]): DependencyCoverage =>
  COVERAGES.find((level) => graphs.some(({ coverage }) => coverage === level)) ?? 'unavailable';

/** Each edge once, the nearest of every name first, so a cut leaves each name its closest edges. */
const mergeEdges = (graphs: readonly DependencyGraph[]) => {
  const merged = new Map<string, { from: string; to: string; kind: DependencyEdgeKind }>();
  const longest = Math.max(...graphs.map(({ edges }) => edges.length));
  for (let index = 0; index < longest; index++) {
    for (const { edges } of graphs) {
      const edge = edges[index];
      if (edge) {
        const { source: from, target: to, kind } = edge;
        merged.set(joinKey(from, to, kind), { from, to, kind });
      }
    }
  }
  return [...merged.values()];
};

export const createLookupServiceTopologyTool = ({
  getBuilder,
  availability,
}: {
  /** The builder, available once the plugin has started. */
  getBuilder: () => DetectionCaseBuilder;
  availability?: ToolAvailabilityConfig;
}): BuiltinToolDefinition<typeof readDependenciesInputSchema> => ({
  id: LOOKUP_SERVICE_TOPOLOGY_TOOL_ID,
  availability,
  type: ToolType.builtin,
  description: `Look up service or feature names in a source's dependency map.

Returns whether the map holds each name (in_topology), coverage and the edges around the names, where from depends on to. omitted_edges above zero means edges may have been left out. It is an upper bound: it adds up the cuts per name, so an edge also returned for another name is counted too.`,
  tags: ['nightshift', 'detection'],
  schema: readDependenciesInputSchema,
  annotations: {
    title: 'Read dependencies',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ source_id: sourceId, names, depth }, { attachments, request, spaceId }) => {
    if (!getNamedSourceIds(attachments).has(sourceId)) {
      return toResult({ status: 'unknown_source', source_id: sourceId });
    }

    const services = [...new Set(names)];
    const graphs = await Promise.all(
      services.map((service) =>
        getBuilder().neighborhoodOf({ request, spaceId, sourceId, service, depth })
      )
    );

    const result: Extract<ReadDependenciesToolResult, { status: 'read' }> = {
      status: 'read',
      source_id: sourceId,
      coverage: toWeakestCoverage(graphs),
      names: services.map((name, index) => ({
        name,
        in_topology: graphs[index].in_topology ?? null,
      })),
      edges: mergeEdges(graphs),
      omitted_edges: graphs.reduce((sum, { omitted_edges: omitted = 0 }) => sum + omitted, 0),
    };
    while (
      result.edges.length &&
      JSON.stringify(result).length > GROUNDING_BOUNDS.max_result_chars
    ) {
      result.edges.pop();
      result.omitted_edges++;
    }
    return toResult(result);
  },
});
