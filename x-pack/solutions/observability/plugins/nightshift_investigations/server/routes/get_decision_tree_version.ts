/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { notFound } from '@hapi/boom';
import { z } from '@kbn/zod/v4';
import {
  diffDecisionTrees,
  parseStoredDecisionTree,
  reinforcedEdgesBetween,
  symptomTreeId,
} from '@kbn/nightshift-decision-trees';
import { getDecisionTreesNotEnabledMessage } from './error_messages';
import { MAX_KEYWORD_LENGTH } from '../../common';
import type { DecisionTreeVersionDetail } from '../../common/decision_trees';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

export const getDecisionTreeVersionRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/decision_trees/{symptom}/versions/{version}',
  options: {
    access: 'internal',
    summary: 'Get a decision tree version',
    description:
      'Returns a single decision-tree version, with the node/edge diff against its predecessor and the edges it reinforced.',
  },
  security: {
    authz: { requiredPrivileges: ['agentBuilder:read'] },
  },
  params: z.object({
    path: z.object({
      symptom: z.string().min(1).max(MAX_KEYWORD_LENGTH),
      version: z.coerce.number().int().positive(),
    }),
  }),
  handler: async ({ request, params, getDecisionTreeStore, isDecisionTreesEnabled }) => {
    if (!isDecisionTreesEnabled()) throw notFound(getDecisionTreesNotEnabledMessage());

    const treeId = symptomTreeId(params.path.symptom);
    const { version: versionNumber } = params.path;
    const store = getDecisionTreeStore(request);

    const version = await store.getVersion(treeId, versionNumber);
    if (!version) {
      throw notFound(
        i18n.translate('xpack.nightshiftInvestigations.routes.decisionTreeVersionNotFound', {
          defaultMessage: 'Decision tree {symptom} version {version} was not found',
          values: { symptom: params.path.symptom, version: versionNumber },
        })
      );
    }

    // v1 has no predecessor, so it carries no diff and counts every reinforcement it holds. A later
    // version whose predecessor is missing reports none, rather than all it ever accumulated.
    const previous =
      versionNumber > 1 ? await store.getVersion(treeId, versionNumber - 1) : undefined;
    const reinforcedEdges =
      versionNumber > 1 && !previous
        ? []
        : reinforcedEdgesBetween(previous?.counts, version.counts);
    const detail: DecisionTreeVersionDetail = {
      ...version,
      edges_reinforced: reinforcedEdges.map(
        ({ source_node_id: sourceNodeId, target_node_id: targetNodeId, condition }) => ({
          source_node_id: sourceNodeId,
          target_node_id: targetNodeId,
          condition,
        })
      ),
      ...(previous
        ? {
            diff: diffDecisionTrees(
              parseStoredDecisionTree(
                previous.mermaid,
                treeId,
                previous.evidence_gatherer_metadata
              ),
              parseStoredDecisionTree(version.mermaid, treeId, version.evidence_gatherer_metadata)
            ),
          }
        : {}),
    };

    return { version: detail };
  },
});
