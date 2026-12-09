/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { cloneDeep } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import type {
  InferenceInferenceEndpointInfo,
  MappingTypeMapping,
} from '@elastic/elasticsearch/lib/api/types';
import type { FindFileStructureResponse, IngestPipeline } from '@kbn/file-upload-common';
import { defaultInferenceEndpoints } from '@kbn/inference-common';
import type { CombinedField } from './types';

const COMMON_LAT_NAMES = ['latitude', 'lat'];
const COMMON_LON_NAMES = ['longitude', 'long', 'lon'];

const DEFAULT_INFERENCE_ENDPOINTS_PRIORITY: readonly string[] = [
  defaultInferenceEndpoints.JINAv5,
  defaultInferenceEndpoints.ELSER_IN_EIS_INFERENCE_ID,
  defaultInferenceEndpoints.ELSER,
  defaultInferenceEndpoints.MULTILINGUAL_E5_SMALL,
];

const EIS_SERVICE = 'elastic';
const ML_NODE_SERVICE = 'elasticsearch';

const hasEisEndpoint = (endpoints: readonly InferenceInferenceEndpointInfo[]): boolean =>
  endpoints.some(({ service }) => service === EIS_SERVICE);

/** Hides endpoints running on ML nodes when any Elastic Inference Service endpoint is available. */
export function filterInferenceEndpoints(
  endpoints: readonly InferenceInferenceEndpointInfo[]
): InferenceInferenceEndpointInfo[] {
  return hasEisEndpoint(endpoints)
    ? endpoints.filter(({ service }) => service !== ML_NODE_SERVICE)
    : [...endpoints];
}

/**
 * Picks the default endpoint: without EIS, the first external endpoint wins, otherwise the highest
 * priority preconfigured endpoint, falling back to the first available one.
 */
export function getDefaultInferenceEndpoint(
  endpoints: readonly InferenceInferenceEndpointInfo[]
): string | undefined {
  const externalEndpoint = hasEisEndpoint(endpoints)
    ? undefined
    : endpoints.find(({ service }) => service !== ML_NODE_SERVICE);

  return (
    externalEndpoint?.inference_id ??
    DEFAULT_INFERENCE_ENDPOINTS_PRIORITY.find((id) =>
      endpoints.some(({ inference_id: inferenceId }) => inferenceId === id)
    ) ??
    endpoints[0]?.inference_id
  );
}

export function getDefaultCombinedFields(results: FindFileStructureResponse) {
  const combinedFields: CombinedField[] = [];
  const geoPointField = getGeoPointField(results);
  if (geoPointField) {
    combinedFields.push(geoPointField);
  }
  return combinedFields;
}

export function addCombinedFieldsToMappings(
  mappings: MappingTypeMapping,
  combinedFields: CombinedField[]
): MappingTypeMapping {
  const updatedMappings = { properties: {}, ...mappings };
  combinedFields.forEach((combinedField) => {
    updatedMappings.properties[combinedField.combinedFieldName] = {
      type: combinedField.mappingType as any,
    };
  });
  return updatedMappings;
}

export function removeCombinedFieldsFromMappings(
  mappings: MappingTypeMapping,
  combinedFields: CombinedField[]
) {
  const updatedMappings = { properties: {}, ...cloneDeep(mappings) };
  combinedFields.forEach((combinedField) => {
    delete updatedMappings.properties[combinedField.combinedFieldName];
  });
  return updatedMappings;
}

export function addCombinedFieldsToPipeline(
  pipeline: IngestPipeline,
  combinedFields: CombinedField[]
) {
  const updatedPipeline = cloneDeep(pipeline);
  combinedFields.forEach((combinedField) => {
    updatedPipeline.processors!.push({
      set: {
        field: combinedField.combinedFieldName,
        value: combinedField.fieldNames
          .map((fieldName) => {
            return `{{${fieldName}}}`;
          })
          .join(combinedField.delimiter),
      },
    });
  });
  return updatedPipeline;
}

export function removeCombinedFieldsFromPipeline(
  pipeline: IngestPipeline,
  combinedFields: CombinedField[]
) {
  const updatedPipeline = cloneDeep(pipeline);
  return {
    ...updatedPipeline,
    processors: updatedPipeline.processors!.filter((processor) => {
      return 'set' in processor
        ? !combinedFields.some((combinedField) => {
            return processor.set.field === combinedField.combinedFieldName;
          })
        : true;
    }),
  };
}

export function isWithinLatRange(
  fieldName: string,
  fieldStats: FindFileStructureResponse['field_stats']
) {
  return (
    fieldName in fieldStats &&
    'max_value' in fieldStats[fieldName] &&
    fieldStats[fieldName]!.max_value! <= 90 &&
    'min_value' in fieldStats[fieldName] &&
    fieldStats[fieldName]!.min_value! >= -90
  );
}

export function isWithinLonRange(
  fieldName: string,
  fieldStats: FindFileStructureResponse['field_stats']
) {
  return (
    fieldName in fieldStats &&
    'max_value' in fieldStats[fieldName] &&
    fieldStats[fieldName]!.max_value! <= 180 &&
    'min_value' in fieldStats[fieldName] &&
    fieldStats[fieldName]!.min_value! >= -180
  );
}

export function getLatLonFields(results: FindFileStructureResponse | undefined) {
  const latFields: string[] = [];
  const lonFields: string[] = [];
  if (results !== undefined) {
    getFieldNames(results).forEach((columnName: string) => {
      if (isWithinLatRange(columnName, results!.field_stats)) {
        latFields.push(columnName);
      }
      if (isWithinLonRange(columnName, results!.field_stats)) {
        lonFields.push(columnName);
      }
    });
  }
  return { latFields, lonFields };
}

export function isLatLonCompatible(results: FindFileStructureResponse | undefined) {
  if (!results) {
    return false;
  }

  const { latFields, lonFields } = getLatLonFields(results);
  const allFields = [...new Set([...latFields, ...lonFields])];
  return latFields.length > 0 && lonFields.length > 0 && allFields.length > 1;
}

export function createGeoPointCombinedField(
  latField: string,
  lonField: string,
  geoPointField: string
): CombinedField {
  return {
    mappingType: 'geo_point',
    delimiter: ',',
    combinedFieldName: geoPointField,
    fieldNames: [latField, lonField],
  };
}

export function createSemanticTextCombinedField(
  sematicTextField: string,
  originalField: string
): CombinedField {
  return {
    mappingType: 'semantic_text',
    combinedFieldName: sematicTextField,
    fieldNames: [originalField],
  };
}

export function getNameCollisionMsg(name: string) {
  return i18n.translate('xpack.fileUpload.nameCollisionMsg', {
    defaultMessage: '"{name}" already exists, please provide a unique name',
    values: { name },
  });
}

export function getFieldNames(results: FindFileStructureResponse): string[] {
  return results.column_names !== undefined
    ? results.column_names
    : Object.keys(results.field_stats);
}

function getGeoPointField(results: FindFileStructureResponse) {
  const fieldNames = getFieldNames(results);

  const latField = fieldNames.find((columnName) => {
    return (
      COMMON_LAT_NAMES.includes(columnName.toLowerCase()) &&
      isWithinLatRange(columnName, results.field_stats)
    );
  });

  const lonField = fieldNames.find((columnName) => {
    return (
      COMMON_LON_NAMES.includes(columnName.toLowerCase()) &&
      isWithinLonRange(columnName, results.field_stats)
    );
  });

  if (!latField || !lonField) {
    return null;
  }

  const combinedFieldNames = [
    'location',
    'point_location',
    `${latField}_${lonField}`,
    `location_${uuidv4()}`,
  ];
  // Use first combinedFieldNames that does not have a naming collision
  const geoPointField = combinedFieldNames.find((name) => {
    return !fieldNames.includes(name);
  });

  return geoPointField ? createGeoPointCombinedField(latField, lonField, geoPointField) : null;
}
