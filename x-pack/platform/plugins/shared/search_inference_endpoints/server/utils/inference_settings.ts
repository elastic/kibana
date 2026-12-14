/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObject } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import {
  type ChatCompletionReasoningEffort,
  type InferenceConnector,
  isInferenceRequestError,
  validateReasoningEffort,
} from '@kbn/inference-common';
import type { InferenceSettingsAttributes, InferenceSettingsResponse } from '../../common/types';

export const parseInferenceSettingsSO = (
  so: SavedObject<InferenceSettingsAttributes>
): InferenceSettingsResponse => {
  const { id, created_at: createdAt, updated_at: updatedAt, attributes } = so;

  return {
    _meta: {
      id,
      createdAt,
      updatedAt,
    },
    data: attributes,
  };
};

export const validateInferenceSettings = (attrs: InferenceSettingsAttributes): string[] => {
  const errors: string[] = [];

  const featureIds = attrs.features.map((f) => f.feature_id);
  const duplicateFeatureIds = featureIds.filter((id, index) => featureIds.indexOf(id) !== index);
  if (duplicateFeatureIds.length > 0) {
    errors.push(
      i18n.translate('xpack.searchInferenceEndpoints.settings.duplicateFeatureIds', {
        defaultMessage: 'Duplicate feature_id values: {ids}',
        values: { ids: [...new Set(duplicateFeatureIds)].join(', ') },
      })
    );
  }

  for (const feature of attrs.features) {
    if (feature.endpoints.length === 0) {
      errors.push(
        i18n.translate('xpack.searchInferenceEndpoints.settings.emptyEndpoints', {
          defaultMessage: 'Feature "{featureId}" must have at least one endpoint',
          values: { featureId: feature.feature_id },
        })
      );
    }

    const endpointIds = feature.endpoints.map((e) => e.id);
    const duplicateEndpointIds = endpointIds.filter(
      (id, index) => endpointIds.indexOf(id) !== index
    );
    if (duplicateEndpointIds.length > 0) {
      errors.push(
        i18n.translate('xpack.searchInferenceEndpoints.settings.duplicateEndpoints', {
          defaultMessage: 'Duplicate endpoints in feature "{featureId}": {ids}',
          values: {
            featureId: feature.feature_id,
            ids: [...new Set(duplicateEndpointIds)].join(', '),
          },
        })
      );
    }
  }

  return errors;
};

export const validateFeatureIds = (
  featureIds: string[],
  isAllowed: (featureId: string) => boolean
): string[] => {
  const unknownFeatureIds = [...new Set(featureIds.filter((featureId) => !isAllowed(featureId)))];
  if (unknownFeatureIds.length === 0) {
    return [];
  }

  return [
    i18n.translate('xpack.searchInferenceEndpoints.settings.unknownFeatureIds', {
      defaultMessage: 'Unknown feature_id values: {ids}',
      values: { ids: unknownFeatureIds.join(', ') },
    }),
  ];
};

const getUnsupportedEffortErrors = (
  connector: InferenceConnector,
  efforts: Set<ChatCompletionReasoningEffort>
): string[] =>
  [...efforts].flatMap((effort) => {
    try {
      validateReasoningEffort(connector, effort);
      return [];
    } catch (e) {
      if (isInferenceRequestError(e)) {
        return [e.message];
      }
      throw e;
    }
  });

/**
 * Checks each stored reasoning effort against the levels its model supports, skipping endpoints that are not found.
 */
export const validateEndpointParameters = async (
  attrs: InferenceSettingsAttributes,
  getConnectorsByIds: (ids: string[]) => Promise<Map<string, InferenceConnector>>,
  logger: Logger
): Promise<string[]> => {
  const effortsByEndpointId = new Map<string, Set<ChatCompletionReasoningEffort>>();
  for (const { endpoints } of attrs.features) {
    for (const { id, parameters } of endpoints) {
      const effort = parameters?.reasoning?.effort;
      if (effort) {
        effortsByEndpointId.set(id, (effortsByEndpointId.get(id) ?? new Set()).add(effort));
      }
    }
  }

  if (effortsByEndpointId.size === 0) {
    return [];
  }

  const connectorsById = await getConnectorsByIds([...effortsByEndpointId.keys()]);
  return [...effortsByEndpointId].flatMap(([id, efforts]) => {
    const connector = connectorsById.get(id);
    if (!connector) {
      logger.warn(`Skipped the reasoning effort check for inference endpoint "${id}": not found`);
      return [];
    }
    return getUnsupportedEffortErrors(connector, efforts);
  });
};
