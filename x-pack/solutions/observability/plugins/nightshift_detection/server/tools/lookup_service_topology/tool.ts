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
  DependencyDirection,
  DependencyEdgeKind,
} from '../../../common/dependency_map';
import { getDetectionCase } from '../../agents/detection_triager/detection_case_attachment';
import { DEPENDENCY_MAP_SETTINGS } from '../../lib/dependency_map/constants';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const LOOKUP_SERVICE_TOPOLOGY_TOOL_ID = 'platform.nightshift.lookup_service_topology';

export const READ_DEPENDENCIES_MAX_NAME_LENGTH = 256;

/** Takes a name seen in the rows; a name that matches nothing returns an empty result, never a throw. */
export const readDependenciesInputSchema = lazySchema(() =>
  z.object({
    name: z.string().min(1).max(READ_DEPENDENCIES_MAX_NAME_LENGTH),
  })
);

export type ReadDependenciesInput = z.infer<typeof readDependenciesInputSchema>;

/**
 * Edges around a name, bounded as the dependency map's neighborhood is (5 hops, 100 edges).
 * `no_case` when the conversation has no detection case.
 */
export type ReadDependenciesToolResult =
  | {
      status: 'read';
      /** Whether a service node has exactly this name; `null` when the map was not read or has none. */
      in_topology: boolean | null;
      coverage: DependencyCoverage;
      edges: Array<{
        from: string;
        to: string;
        kind: DependencyEdgeKind;
        direction: DependencyDirection;
      }>;
      omitted_edges: number;
    }
  | { status: 'no_case' };

const toResult = (data: ReadDependenciesToolResult) => ({
  results: [{ type: ToolResultType.other, data }],
});

const NOT_READ: ReadDependenciesToolResult = {
  status: 'read',
  in_topology: null,
  coverage: 'unavailable',
  edges: [],
  omitted_edges: 0,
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
  description: `Look up a service or feature name in the dependency map of the signal's source.

Returns whether the map holds the name (in_topology), how complete the map is (coverage) and the calls and dependencies around the name, up to ${DEPENDENCY_MAP_SETTINGS.max_graph_depth} hops and ${DEPENDENCY_MAP_SETTINGS.max_graph_edges} edges. Call it for every name you put in impact.affected.

Args:
    name: A service or feature name seen in the rows.`,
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
  handler: async ({ name }, { attachments, request, spaceId }) => {
    const detectionCase = getDetectionCase(attachments);
    if (!detectionCase) return toResult({ status: 'no_case' });

    const service = name.trim();
    if (service === '') return toResult(NOT_READ);

    const graph = await getBuilder().neighborhoodOf({
      request,
      spaceId,
      sourceId: detectionCase.source_id,
      service,
      depth: DEPENDENCY_MAP_SETTINGS.max_graph_depth,
    });
    const inTopology = graph.in_topology ?? null;

    return toResult({
      status: 'read',
      in_topology: inTopology,
      coverage: graph.coverage,
      edges: graph.edges.map(({ source, target, kind, direction }) => ({
        from: source,
        to: target,
        kind,
        direction,
      })),
      omitted_edges: graph.omitted_edges ?? 0,
    });
  },
});
