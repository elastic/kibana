/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import { IndexPatternsFetcher } from '@kbn/data-views-plugin/server';
import type { IRuleExecutionLogForExecutors } from '../../rule_monitoring';
import type { RuleParams } from '../../rule_schema';
import {
  hasTimestampFields,
  isMachineLearningParams,
  isThreatParams,
  checkForFrozenIndices,
} from '../utils/utils';
import { withSecuritySpan } from '../../../../utils/with_security_span';

export interface RunExecutionValidationParams {
  params: RuleParams;
  inputIndex: string[];
  ruleName: string;
  scopedClusterClient: IScopedClusterClient;
  runtimeMappings: estypes.MappingRuntimeFields | undefined;
  primaryTimestamp: string;
  secondaryTimestamp: string | undefined;
  ruleExecutionLogger: IRuleExecutionLogForExecutors;
  isServerless: boolean;
}

export interface RunExecutionValidationResult {
  skipExecution: boolean;
  warnings: string[];
  frozenIndicesQueriedCount: number;
  dateNanosTimestampFields: string[];
  mixedTimestampFields: string[];
}

/**
 * Runs pre-execution validation for a security rule: index pattern resolution,
 * threat index validation (for indicator match rules), timestamp field checks,
 * and frozen indices detection. Returns warnings and whether execution should be skipped.
 */
/**
 * Whether any index, alias or data stream matches the (non-excluding) input patterns, regardless
 * of whether it can be read. Resolving fails (and resolves to `false`) when the user lacks
 * `view_index_metadata`, in which case the run is skipped as before.
 */
const indexNamesResolve = async ({
  scopedClusterClient,
  inputIndex,
  ruleExecutionLogger,
}: {
  scopedClusterClient: IScopedClusterClient;
  inputIndex: string[];
  ruleExecutionLogger: IRuleExecutionLogForExecutors;
}): Promise<boolean> => {
  const names = inputIndex.filter((pattern) => !pattern.startsWith('-'));
  if (names.length === 0) {
    return false;
  }
  try {
    const resolved = await withSecuritySpan('resolveIndex', () =>
      scopedClusterClient.asCurrentUser.indices.resolveIndex({
        name: names,
        expand_wildcards: 'open',
        allow_no_indices: true,
        ignore_unavailable: true,
      })
    );
    return (
      resolved.indices.length > 0 ||
      resolved.aliases.length > 0 ||
      resolved.data_streams.length > 0
    );
  } catch (exc) {
    ruleExecutionLogger.debug(`Resolving index names ${JSON.stringify(names)} failed: ${exc}`);
    return false;
  }
};

export const runExecutionValidation = async (
  options: RunExecutionValidationParams
): Promise<RunExecutionValidationResult> => {
  const {
    params,
    inputIndex,
    ruleName,
    scopedClusterClient,
    runtimeMappings,
    primaryTimestamp,
    secondaryTimestamp,
    ruleExecutionLogger,
    isServerless,
  } = options;

  const warnings: string[] = [];
  let skipExecution = false;
  let frozenIndicesQueriedCount = 0;
  let dateNanosTimestampFields: string[] = [];
  let mixedTimestampFields: string[] = [];

  if (isMachineLearningParams(params)) {
    return {
      skipExecution: false,
      warnings: [],
      frozenIndicesQueriedCount: 0,
      dateNanosTimestampFields: [],
      mixedTimestampFields: [],
    };
  }

  const timestampFields = secondaryTimestamp
    ? [primaryTimestamp, secondaryTimestamp]
    : [primaryTimestamp];
  const indexPatterns = new IndexPatternsFetcher(scopedClusterClient.asCurrentUser);

  try {
    const { matchedIndexPatterns, matchedIndices } =
      await indexPatterns.getIndexPatternMatches(inputIndex);

    // Collect rule execution metrics
    ruleExecutionLogger.logMetric('matched_indices_count', matchedIndices?.length);

    if (matchedIndexPatterns.length === 0) {
      // Field capabilities match nothing both when no index exists and when the indices exist
      // but cannot be read (a read block, no available shard): the fetcher reports an error as
      // an empty match. Resolving the names tells the two apart, so that a rule over an unreadable
      // index runs, fails its search with the real error and records a gap for the window instead
      // of being skipped as if the index did not exist.
      if (await indexNamesResolve({ scopedClusterClient, inputIndex, ruleExecutionLogger })) {
        ruleExecutionLogger.debug(
          `No field capabilities for the indices matching ${JSON.stringify(
            inputIndex
          )} although they resolve; running the rule so that the search reports the failure.`
        );
      } else {
        warnings.push(
          `Unable to find matching indices for rule ${ruleName}. This warning will persist until one of the following occurs: a matching index is created or the rule is disabled.`
        );
        skipExecution = true;
      }
    }
  } catch (exc) {
    warnings.push(`Encountered an error validating index patterns: ${exc}`);
  }

  if (isThreatParams(params)) {
    try {
      const { matchedIndexPatterns: matchedThreatIndexPatterns } =
        await indexPatterns.getIndexPatternMatches(params.threatIndex);

      if (matchedThreatIndexPatterns.length === 0) {
        // Same distinction as for the source indices above: an unreadable threat index runs and
        // fails its search, a missing one skips the run.
        if (
          await indexNamesResolve({
            scopedClusterClient,
            inputIndex: params.threatIndex,
            ruleExecutionLogger,
          })
        ) {
          ruleExecutionLogger.debug(
            `No field capabilities for the threat indices matching ${JSON.stringify(
              params.threatIndex
            )} although they resolve; running the rule so that the search reports the failure.`
          );
        } else {
          warnings.push(
            `Unable to find matching threat indicator indices for rule ${ruleName}. This warning will persist until one of the following occurs: a matching threat index is created or the rule is disabled.`
          );
          skipExecution = true;
        }
      }
    } catch (exc) {
      warnings.push(`Encountered an error validating threat index patterns: ${exc}`);
    }

    if (!skipExecution) {
      try {
        const threatFieldCapsResponse = await withSecuritySpan('fieldCapsThreatIndex', () =>
          scopedClusterClient.asCurrentUser.fieldCaps(
            {
              index: params.threatIndex,
              fields: timestampFields,
              include_unmapped: true,
              ignore_unavailable: true,
            },
            { meta: true }
          )
        );

        const { warningMessage: missingThreatTimestampWarning } = await hasTimestampFields({
          timestampField: primaryTimestamp,
          timestampFieldCapsResponse: threatFieldCapsResponse,
          ruleExecutionLogger,
        });
        if (missingThreatTimestampWarning) {
          warnings.push(missingThreatTimestampWarning);
        }
      } catch (exc) {
        warnings.push(`Threat index timestamp fields check failed to execute ${exc}`);
      }
    }
  }

  if (skipExecution) {
    return {
      skipExecution,
      warnings,
      frozenIndicesQueriedCount,
      dateNanosTimestampFields,
      mixedTimestampFields,
    };
  }

  try {
    const fieldCapsResponse = await withSecuritySpan('fieldCaps', () =>
      scopedClusterClient.asCurrentUser.fieldCaps(
        {
          index: inputIndex,
          fields: timestampFields,
          include_unmapped: true,
          runtime_mappings: runtimeMappings,
          ignore_unavailable: true,
        },
        { meta: true }
      )
    );

    const { warningMessage: missingTimestampWarning } = await hasTimestampFields({
      timestampField: primaryTimestamp,
      timestampFieldCapsResponse: fieldCapsResponse,
      ruleExecutionLogger,
    });
    if (missingTimestampWarning) {
      warnings.push(missingTimestampWarning);
    }

    // date_nanos sort values need special handling in search_after pagination
    dateNanosTimestampFields = timestampFields.filter(
      (field) => 'date_nanos' in (fieldCapsResponse.body.fields[field] ?? {})
    );
    mixedTimestampFields = timestampFields.filter((field) => {
      const types = fieldCapsResponse.body.fields[field];
      return types != null && 'date' in types && 'date_nanos' in types;
    });
  } catch (exc) {
    warnings.push(`Timestamp fields check failed to execute ${exc}`);
  }

  if (!isServerless) {
    try {
      const frozenIndices = await checkForFrozenIndices({
        inputIndices: inputIndex,
        internalEsClient: scopedClusterClient.asInternalUser,
        currentUserEsClient: scopedClusterClient.asCurrentUser,
        to: params.to,
        from: params.from,
        primaryTimestamp,
        secondaryTimestamp,
      });

      if (frozenIndices.length > 0) {
        frozenIndicesQueriedCount = frozenIndices.length;
      }
    } catch (exc) {
      warnings.push(`Frozen indices check failed to execute ${exc}`);
    }
  }

  return {
    skipExecution,
    warnings,
    frozenIndicesQueriedCount,
    dateNanosTimestampFields,
    mixedTimestampFields,
  };
};
