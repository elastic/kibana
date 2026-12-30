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
import { TRIAGER_ANSWER_LIMITS } from '../../../common/detection_triager_answer';
import { getBatchCase } from '../../agents/detection_triager/detection_case_attachment';
import { DEPENDENCY_MAP_SETTINGS } from '../../lib/dependency_map/constants';
import { GROUNDING_BOUNDS } from '../../lib/grounding/grounding_limits';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const LOOKUP_SERVICE_TOPOLOGY_TOOL_ID = 'platform.nightshift.lookup_service_topology';

export const READ_DEPENDENCIES_MAX_NAME_LENGTH = 256;

/**
 * Takes a name seen in the rows and the `detection_id` of the case it was seen in, whose source's
 * map is read; a name that matches nothing returns an empty result, never a throw. With no
 * `detection_id`, a case is read only when it is the only one in the conversation.
 */
export const readDependenciesInputSchema = lazySchema(() =>
  z.object({
    name: z
      .string()
      .min(1)
      .max(READ_DEPENDENCIES_MAX_NAME_LENGTH)
      .describe('Exact service or feature name from a row or a dependency lookup.'),
    detection_id: z
      .string()
      .min(1)
      .max(TRIAGER_ANSWER_LIMITS.event_id_max_length)
      .optional()
      .describe('Case whose source supplies the map. Omit only when a single case is attached.'),
  })
);

export type ReadDependenciesInput = z.infer<typeof readDependenciesInputSchema>;

/**
 * Edges around a name, bounded by the map neighborhood and the grounding result budget.
 * It carries the `detection_id` of the case it was read for: `in_topology` is relative to that
 * case's map. `no_case` when the conversation has no such case: no batch, an id outside it, or no id
 * with several cases.
 */
export type ReadDependenciesToolResult =
  | {
      status: 'read';
      detection_id: string;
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

const notRead = (detectionId: string): ReadDependenciesToolResult => ({
  status: 'read',
  detection_id: detectionId,
  in_topology: null,
  coverage: 'unavailable',
  edges: [],
  omitted_edges: 0,
});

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

Returns whether the map holds the name (in_topology), coverage and nearby dependencies, up to ${DEPENDENCY_MAP_SETTINGS.max_graph_depth} hops and ${DEPENDENCY_MAP_SETTINGS.max_graph_edges} edges. omitted_edges counts edges left out.`,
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
  handler: async ({ name, detection_id: detectionId }, { attachments, request, spaceId }) => {
    const detectionCase = getBatchCase(attachments, detectionId);
    if (!detectionCase) return toResult({ status: 'no_case' });

    const service = name.trim();
    if (service === '') return toResult(notRead(detectionCase.detection_id));

    const graph = await getBuilder().neighborhoodOf({
      request,
      spaceId,
      sourceId: detectionCase.source_id,
      service,
      depth: DEPENDENCY_MAP_SETTINGS.max_graph_depth,
    });
    const inTopology = graph.in_topology ?? null;

    const result: ReadDependenciesToolResult = {
      status: 'read',
      detection_id: detectionCase.detection_id,
      in_topology: inTopology,
      coverage: graph.coverage,
      edges: graph.edges.map(({ source, target, kind, direction }) => ({
        from: source,
        to: target,
        kind,
        direction,
      })),
      omitted_edges: graph.omitted_edges ?? 0,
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
