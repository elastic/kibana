/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { type DataTableRecord, getFieldValue } from '@kbn/discover-utils';

import { field_maps_field_names_ALERT_ANCESTORS_ID as ALERT_ANCESTORS_ID } from '@kbn/security-solution-detection-common';
import { useIsAnalyzerEnabled } from '../../../../../detections/hooks/use_is_analyzer_enabled';
import { useLicense } from '../../../../../common/hooks/use_license';
import { isRulePreviewDocument } from '../../../../shared/utils/is_rule_preview_document';
import { getNonLocalQualifiedIndex } from '../../../../shared/utils/non_local_index';
import { ANCESTOR_INDEX } from '../../../main/constants/field_names';

export interface UseShowRelatedAlertsByAncestryParams {
  /**
   * The alert or event document
   */
  hit: DataTableRecord;
}

export interface UseShowRelatedAlertsByAncestryResult {
  /**
   * Returns true if the user has at least platinum privilege, and if the document has ancestry data
   */
  show: boolean;
  /**
   * Value of the document id for fetching ancestry alerts
   */
  ancestryDocumentId: string;
  /**
   * Project-qualified index of the ancestry document, used to disambiguate the same `_id` across
   * linked projects (CPS). Undefined when the document has no index.
   */
  ancestryDocumentIndex?: string;
}

/**
 * Returns true if the user has at least platinum privilege, and if the document has ancestry data.
 * For rule preview documents the ancestry document id is the ancestor's id rather than the hit id.
 */
export const useShowRelatedAlertsByAncestry = ({
  hit,
}: UseShowRelatedAlertsByAncestryParams): UseShowRelatedAlertsByAncestryResult => {
  const hasProcessEntityInfo = useIsAnalyzerEnabled(hit);
  const isRulePreview = isRulePreviewDocument(hit);

  const ancestorId = (getFieldValue(hit, ALERT_ANCESTORS_ID) as string) ?? '';
  const ancestryDocumentId = isRulePreview ? ancestorId : (hit.raw._id ?? '');

  // Mirror the index the Analyzer preview threads: for rule-preview documents the ancestry lookup
  // targets the ancestor (which can live in a linked project even though the preview alert is
  // stored locally), so pass its project-qualified index for cross-project disambiguation;
  // otherwise use the document's own `_index` (the fanned-in linked-alert case).
  const ancestryDocumentIndex = isRulePreview
    ? getNonLocalQualifiedIndex(
        (getFieldValue(hit, ANCESTOR_INDEX) as string) ?? hit.raw._index ?? '',
        hit.raw._index ?? (getFieldValue(hit, '_index') as string) ?? ''
      )
    : hit.raw._index;

  const hasAtLeastPlatinum = useLicense().isPlatinumPlus();

  const show = hasProcessEntityInfo && hasAtLeastPlatinum;

  return useMemo(
    () => ({
      show,
      ancestryDocumentId,
      ancestryDocumentIndex,
    }),
    [ancestryDocumentId, ancestryDocumentIndex, show]
  );
};
