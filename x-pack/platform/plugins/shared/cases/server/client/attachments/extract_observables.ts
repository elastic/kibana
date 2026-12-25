/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFlattenedObject } from '@kbn/std';

import {
  MAX_OBSERVABLE_VALUE_LENGTH,
  CASE_CONFIGURE_SAVED_OBJECT,
} from '../../../common/constants';
import type { UnifiedAttachmentPayload } from '../../../common/types/domain/attachment/v2';
import type { Case } from '../../../common/types/domain';
import type { AlertInfo } from '../../common/types';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import { LICENSING_CASE_OBSERVABLES_FEATURE } from '../../common/constants';
import { DEFAULT_OBSERVABLE_TYPES } from '../../../common/observables/default_observable_types';
import { resolveObservableTypes } from '../../../common/observables/resolve_observable_types';
import { getObservablesFromEcs } from '../../../common/observables/get_observables_from_ecs';
import type { FlattedEcsData } from '../../../common/observables/get_observables_from_ecs';
import { toStringArray } from '../../../common/utils/attachments/string_utils';
import { getIndexFromMetadata } from '../../../common/utils/attachments/index_metadata';
import {
  isUnifiedAlertAttachment,
  isUnifiedEventAttachment,
} from '../../../common/utils/attachments/v2_type_guards';
import { applyObservablesToCase } from '../cases/observables';
import { emitObservablesAddedEvent } from '../cases/trigger_utils';
import type { CasesClientArgs } from '../types';
import { buildFilter } from '../utils';

/**
 * Zip alert/event ids and indices into AlertInfo pairs.
 * If a single index is provided for multiple ids, it is applied to all ids.
 */
const zipIdsAndIndices = (ids: string[], indices: string[]): AlertInfo[] => {
  if (ids.length === 0 || indices.length === 0) return [];
  return ids.map((id, i) => ({
    id,
    index: indices.length === 1 ? indices[0] : (indices[i] ?? indices[0]),
  }));
};

/**
 * Extract AlertInfo (id + index pairs) from a single unified attachment.
 * Non-alert/event attachments produce an empty array.
 */
const getAlertInfoFromAttachment = (attachment: UnifiedAttachmentPayload): AlertInfo[] => {
  if (isUnifiedAlertAttachment(attachment) || isUnifiedEventAttachment(attachment)) {
    return zipIdsAndIndices(
      toStringArray(attachment.attachmentId),
      toStringArray(getIndexFromMetadata(attachment.metadata))
    );
  }

  return [];
};

/**
 * Convert a flat ECS doc (key → unknown value) to the FlattedEcsData format
 * expected by getObservablesFromEcs.
 */
const toFlattedEcsData = (flatDoc: Record<string, unknown>): FlattedEcsData[] =>
  Object.entries(flatDoc).map(([field, value]) => ({
    field,
    value: toStringArray(value),
  }));

// A failed read throws, so the caller skips the extraction. Defaults would re-enable the fields and values that the owner turned off.
const getObservableTypesForOwner = async (
  owner: string,
  { unsecuredSavedObjectsClient, services: { caseConfigureService } }: CasesClientArgs
) => {
  const configurations = await caseConfigureService.find({
    unsecuredSavedObjectsClient,
    options: {
      filter: buildFilter({
        filters: owner,
        field: 'owner',
        operator: 'or',
        type: CASE_CONFIGURE_SAVED_OBJECT,
      }),
    },
  });
  const attributes = configurations.saved_objects[0]?.attributes;

  return resolveObservableTypes(
    DEFAULT_OBSERVABLE_TYPES,
    attributes?.observableTypes ?? [],
    attributes?.observableTypeSettings ?? []
  );
};

/**
 * Best-effort: extract observables from the alert/event attachments in a
 * bulkCreate request and persist them to the case.
 *
 * - Gated on case.settings.extractObservables === true.
 * - Requires a Platinum license; skips (debug-log) if the license is insufficient.
 * - Never throws — a failure here must not abort the attachment creation.
 * - Returns the patched case when new observables were saved, otherwise `undefined`.
 *
 * `owner` is the owner the attachments were authorized against. The add reads the case again and
 * skips a case that an import gave another owner since, rather than return it to a caller
 * authorized only for this owner.
 *
 * Authorization note: the resulting write to `observables` / `total_observables`
 * is a side effect of an already-authorized bulkCreateAttachments operation and
 * intentionally does NOT re-check ensureAuthorized(updateCase). This mirrors the
 * existing pattern for total_alerts increments triggered by alert attachment
 * creation — the attachment-level authorization is considered sufficient.
 */
export const extractAndAddObservables = async (
  caseId: string,
  attachments: UnifiedAttachmentPayload[],
  { settings, owner }: Pick<Case, 'settings' | 'owner'>,
  clientArgs: CasesClientArgs
): Promise<CaseSavedObjectTransformed | undefined> => {
  if (!settings?.extractObservables) {
    return;
  }

  const {
    logger,
    services: { alertsService, caseService, licensingService },
  } = clientArgs;

  try {
    // License gate
    const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

    if (!hasPlatinumLicenseOrGreater) {
      logger.debug(
        `[extractAndAddObservables] Skipping observable extraction for case ${caseId}: Platinum license required`
      );
      return;
    }

    licensingService.notifyUsage(LICENSING_CASE_OBSERVABLES_FEATURE);

    const documentInfo = attachments.flatMap(getAlertInfoFromAttachment);

    if (documentInfo.length === 0) {
      return;
    }

    // Fetch the ECS source documents
    const mgetResponse = await alertsService.getAlerts(documentInfo);

    if (!mgetResponse || mgetResponse.docs.length === 0) {
      return;
    }

    // Flatten each _source into FlattedEcsData[] for the extractor
    const ecsDataArray: FlattedEcsData[][] = mgetResponse.docs.reduce<FlattedEcsData[][]>(
      (allDocs, doc) => {
        if ('_source' in doc && doc._source != null && typeof doc._source === 'object') {
          allDocs.push(toFlattedEcsData(getFlattenedObject(doc._source)));
        }
        return allDocs;
      },
      []
    );

    if (ecsDataArray.length === 0) {
      return;
    }

    const observableTypes = await getObservableTypesForOwner(owner, clientArgs);
    const observables = getObservablesFromEcs(ecsDataArray, observableTypes);

    if (observables.length === 0) {
      return;
    }

    // Extracted values bypass the request schemas, so the length bound is enforced here; the
    // description is always the fixed auto-extract text. Values are skipped rather than truncated,
    // which would corrupt the indicator; only the count is logged.
    const observablesWithinBounds = observables.filter(
      ({ value }) => value.length <= MAX_OBSERVABLE_VALUE_LENGTH
    );
    const skippedCount = observables.length - observablesWithinBounds.length;

    if (skippedCount > 0) {
      logger.warn(
        `[extractAndAddObservables] Skipped ${skippedCount} observable(s) for case ${caseId}: the value exceeds the maximum length`
      );
    }

    if (observablesWithinBounds.length === 0) {
      return;
    }

    // Read again rather than passed in by the attachment routes: after the attachments' write, their
    // copy of the case has its first read's observables but a later version, which would let the
    // add overwrite observables saved since.
    const currentCase = await caseService.getCase({ id: caseId });
    if (currentCase.attributes.owner !== owner) {
      logger.warn(
        `[extractAndAddObservables] Skipping observable extraction for case ${caseId}: its owner changed while the attachments were added`
      );
      return;
    }

    const result = await applyObservablesToCase(
      caseId,
      observablesWithinBounds,
      clientArgs,
      currentCase
    );
    if (result.status === 'skipped') {
      logger.debug(
        `[extractAndAddObservables] No new observables added to case ${caseId} (${result.reason})`
      );
      return;
    }

    // Best-effort path — a bus error here is caught by the outer try and logged.
    emitObservablesAddedEvent(clientArgs, result.caseWithPatch, result.newlyAddedObservables);

    logger.debug(
      `[extractAndAddObservables] Added ${result.newlyAddedObservables.length} observable(s) to case ${caseId}`
    );

    return result.caseWithPatch;
  } catch (error) {
    logger.warn(
      `[extractAndAddObservables] Failed to extract observables for case ${caseId}: ${error}`
    );
  }
};
