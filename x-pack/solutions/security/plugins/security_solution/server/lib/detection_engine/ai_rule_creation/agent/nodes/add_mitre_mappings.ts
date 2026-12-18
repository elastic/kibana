/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JsonOutputParser } from '@langchain/core/output_parsers';
import type { InferenceChatModel } from '@kbn/inference-langchain';
import type { ToolEventEmitter } from '@kbn/agent-builder-server';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';
import type { MitreEntitySummaryBuckets, MitreFramework } from '@kbn/security-mitre-attack-common';
import {
  MITRE_FRAMEWORKS,
  THREAT_FRAMEWORK_DISPLAY_NAME,
  THREAT_FRAMEWORK_NAME,
} from '@kbn/security-mitre-attack-common';
import type { RuleCreationState } from '../state';
import { MITRE_MAPPING_SELECTION_PROMPT } from './prompts';
import { resolveMitreBucketsByFramework } from '../../../mitre/resolve_mitre_buckets';
import type {
  Threat,
  ThreatTechnique,
} from '../../../../../../common/api/detection_engine/model/rule_schema/common_attributes.gen';

interface MitreSelection {
  // Array of tactic IDs like ["TA0001", "TA0002"] (ATT&CK) or ["AML.TA0000"] (ATLAS)
  tactics: string[];
  techniques: Array<{
    id: string;
    // Array of subtechnique IDs like ["T1078.001"] (ATT&CK) or ["AML.T0024.002"] (ATLAS)
    subtechnique?: string[];
  }>;
}

interface MitreMappingSelectionResponse extends MitreSelection {
  // ICS ids have the same shape as some Enterprise ids, so ICS selections are kept in their own block.
  ics?: Partial<MitreSelection>;
}

interface FrameworkLookup {
  framework: MitreFramework;
  tacticsMap: Map<string, MitreEntitySummaryBuckets['tactics'][number]>;
  techniquesMap: Map<string, MitreEntitySummaryBuckets['techniques'][number]>;
  subtechniquesMap: Map<string, MitreEntitySummaryBuckets['subtechniques'][number]>;
}

// Frameworks whose ids are unambiguous by prefix/range and share the top-level selection.
const TOP_LEVEL_SELECTION_FRAMEWORKS: readonly MitreFramework[] = MITRE_FRAMEWORKS.filter(
  (framework) => framework !== 'ics'
);

interface AddMitreMappingsNodeParams {
  model: InferenceChatModel;
  events?: ToolEventEmitter;
  /** Resolved managed MITRE data client. Absent when xpack.mitreAttack.managedSourceEnabled is off. */
  mitreDataClient?: MitreAttackDataClient;
}

const buildLookups = (
  frameworks: readonly MitreFramework[],
  bucketsByFramework: Partial<Record<MitreFramework, MitreEntitySummaryBuckets>>
): FrameworkLookup[] =>
  frameworks.flatMap((framework) => {
    const buckets = bucketsByFramework[framework];
    if (!buckets) {
      return [];
    }
    return [
      {
        framework,
        tacticsMap: new Map(buckets.tactics.map((t) => [t.id, t])),
        techniquesMap: new Map(buckets.techniques.map((t) => [t.id, t])),
        subtechniquesMap: new Map(buckets.subtechniques.map((s) => [s.id, s])),
      },
    ];
  });

const formatSelection = (
  response: Partial<MitreSelection>,
  lookups: FrameworkLookup[]
): Array<Threat> => {
  const threatMappings: Array<Threat> = [];

  // A valid technique picked under the wrong tactic is re-homed under its own tactic instead
  // of being dropped, but only when it belongs to exactly one tactic. A multi-tactic technique
  // has no unambiguous home, so when none of its tactics was selected it is dropped.
  const tacticIds = new Set(response.tactics ?? []);
  for (const { id } of response.techniques ?? []) {
    const techData = lookups
      .find(({ techniquesMap }) => techniquesMap.has(id))
      ?.techniquesMap.get(id);
    if (techData?.tactic_ids.length === 1) {
      tacticIds.add(techData.tactic_ids[0]);
    }
  }

  for (const tacticId of tacticIds) {
    const lookup = lookups.find(({ tacticsMap }) => tacticsMap.has(tacticId));
    const tacticData = lookup?.tacticsMap.get(tacticId);
    if (lookup && tacticData) {
      const { framework, techniquesMap, subtechniquesMap } = lookup;
      // Find techniques that belong to this tactic and validate them against managed data
      const relevantTechniques = (response.techniques || [])
        .map((tech) => {
          const techData = techniquesMap.get(tech.id);
          if (!techData) {
            return null;
          }
          // Check if technique belongs to this tactic via ID (managed shape uses tactic_ids)
          if (!techData.tactic_ids.includes(tacticData.id)) {
            return null;
          }
          return { techData, subtechniqueIds: tech.subtechnique || [] };
        })
        .filter((item) => item !== null);

      // Format techniques with subtechniques using managed-shape data
      const formattedTechniques = relevantTechniques.map(({ techData, subtechniqueIds }) => {
        const formatted: ThreatTechnique = {
          id: techData.id,
          name: techData.name,
          reference: techData.reference,
        };

        // Add subtechniques if present — validate and resolve from managed data
        if (subtechniqueIds.length > 0) {
          const formattedSubtechniques = subtechniqueIds
            .map((subId) => {
              const subData = subtechniquesMap.get(subId);
              if (!subData) {
                return null;
              }
              // Verify subtechnique belongs to the parent technique via technique_id
              if (subData.technique_id !== techData.id) {
                return null;
              }
              return {
                id: subData.id,
                name: subData.name,
                reference: subData.reference,
              };
            })
            .filter((sub) => sub !== null);

          if (formattedSubtechniques.length > 0) {
            formatted.subtechnique = formattedSubtechniques;
          }
        }

        return formatted;
      });

      threatMappings.push({
        framework: THREAT_FRAMEWORK_NAME[framework],
        tactic: {
          id: tacticData.id,
          name: tacticData.name,
          reference: tacticData.reference,
        },
        technique: formattedTechniques,
      });
    }
  }

  return threatMappings;
};

/**
 * Validates and formats the MITRE mapping response according to the Threat schema.
 * Operates on the managed shape: techniques carry `tactic_ids` (ID-based membership),
 * and subtechniques carry `technique_id` for parent-technique validation. Enterprise and
 * ATLAS selections are resolved from the top-level arrays and ICS selections only from the
 * `ics` block, each against its own framework's data, so frameworks never mix in one entry.
 */
export const formatMitreMapping = (
  response: MitreMappingSelectionResponse,
  bucketsByFramework: Partial<Record<MitreFramework, MitreEntitySummaryBuckets>>
): Array<Threat> => [
  ...formatSelection(response, buildLookups(TOP_LEVEL_SELECTION_FRAMEWORKS, bucketsByFramework)),
  ...formatSelection(response.ics ?? {}, buildLookups(['ics'], bucketsByFramework)),
];

const ATLAS_ID_PREFIX = 'AML.';

/**
 * Returns the frameworks the model response selected anything for. Enterprise and ATLAS share the
 * top-level arrays and are told apart by the ATLAS id prefix, while ICS is read from its own block.
 */
const getSelectedFrameworks = (response: MitreMappingSelectionResponse): MitreFramework[] => {
  const topLevelIds = [
    ...(response.tactics ?? []),
    ...(response.techniques ?? []).map(({ id }) => id),
  ];
  const icsIds = [
    ...(response.ics?.tactics ?? []),
    ...(response.ics?.techniques ?? []).map(({ id }) => id),
  ];
  const selected: MitreFramework[] = [];
  if (topLevelIds.some((id) => !id.startsWith(ATLAS_ID_PREFIX))) {
    selected.push('enterprise');
  }
  if (topLevelIds.some((id) => id.startsWith(ATLAS_ID_PREFIX))) {
    selected.push('atlas');
  }
  if (icsIds.length > 0) {
    selected.push('ics');
  }
  return selected;
};

export const addMitreMappingsNode = ({
  model,
  events,
  mitreDataClient,
}: AddMitreMappingsNodeParams) => {
  const jsonParser = new JsonOutputParser<MitreMappingSelectionResponse>();

  return async (state: RuleCreationState): Promise<RuleCreationState> => {
    events?.reportProgress('Analyzing rule to identify relevant MITRE tactics and techniques...');

    try {
      const mitreSelectionChain = MITRE_MAPPING_SELECTION_PROMPT.pipe(model).pipe(jsonParser);

      const ruleTags = Array.isArray(state?.rule?.tags) ? state.rule.tags.join(', ') : '';

      const mitreSelectionResult = await mitreSelectionChain.invoke({
        user_request: state.userQuery,
        esql_query: state?.rule?.query || '',
        rule_tags: ruleTags,
      });
      const bucketsByFramework = await resolveMitreBucketsByFramework(
        mitreDataClient,
        MITRE_FRAMEWORKS
      );
      if (Object.keys(bucketsByFramework).length === 0) {
        throw new Error('MITRE data is unavailable');
      }

      const threatMappings = formatMitreMapping(mitreSelectionResult, bucketsByFramework);
      // Selections for a framework whose data failed to load are dropped by the formatter, so
      // surface them instead of silently reporting fewer mappings.
      const warnings = getSelectedFrameworks(mitreSelectionResult)
        .filter((framework) => !bucketsByFramework[framework])
        .map(
          (framework) =>
            `MITRE ${THREAT_FRAMEWORK_DISPLAY_NAME[framework]} data is unavailable; its selected mappings were not added`
        );

      events?.reportProgress(
        `Identified ${threatMappings.length} MITRE mapping(s) with ${threatMappings.reduce(
          (sum, m) => sum + (m.technique?.length || 0),
          0
        )} technique(s)`
      );

      return {
        ...state,
        rule: {
          threat: threatMappings,
        },
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    } catch (error) {
      events?.reportProgress(`Failed to add MITRE mappings: ${error.message}`);
      // Don't fail the entire rule creation if MITRE mapping fails
      return {
        ...state,
        warnings: [`Failed to add MITRE mappings: ${error.message}`],
      };
    }
  };
};
