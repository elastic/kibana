/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { KnowledgeIndicator } from '@kbn/nightshift-ai';
import React, { useMemo } from 'react';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../../../common/ebt_constants';
import { SeverityBadge } from '../../../../../components/ui/severity_badge';
import { getKnowledgeIndicatorTitle } from '../../utils/get_knowledge_indicator_title';
import { getFeatureTypeLabel } from '../../utils/get_feature_type_label';

interface DeleteTableItemsModalProps {
  title: string;
  items: KnowledgeIndicator[];
  onConfirm: () => void;
  onCancel: () => void;
  isLoading?: boolean;
  confirmEbtAction?: string;
  /** An action that can be taken back, such as unlinking a query: no permanent-delete warning. */
  reversibleAction?: { confirmLabel: string; consequence: string };
}

export function DeleteTableItemsModal({
  title,
  items,
  onConfirm,
  onCancel,
  isLoading = false,
  confirmEbtAction = NIGHTSHIFT_EBT_ACTIONS.CONFIRM_DELETE_KNOWLEDGE_INDICATORS,
  reversibleAction,
}: DeleteTableItemsModalProps) {
  const listItems = useMemo(
    () =>
      items.map((item) => {
        return {
          title: getKnowledgeIndicatorTitle(item),
          description: (
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              {item.kind === 'feature' ? (
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow">{getFeatureTypeLabel(item.feature.type)}</EuiBadge>
                </EuiFlexItem>
              ) : null}
              {item.kind === 'query' ? (
                <EuiFlexItem grow={false}>
                  <SeverityBadge score={item.query.severity_score} />
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          ),
        };
      }),
    [items]
  );

  return (
    <EuiModal
      onClose={isLoading ? () => {} : onCancel}
      aria-label={MODAL_ARIA_LABEL}
      maxWidth={600}
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle>{title}</EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiText>{reversibleAction?.consequence ?? CONSEQUENCE_MESSAGE}</EuiText>
        <EuiSpacer size="m" />
        {reversibleAction ? null : (
          <>
            <KbnWarningCallout announceOnMount title={WARNING_MESSAGE} />
            <EuiSpacer size="m" />
          </>
        )}
        <div css={MODAL_TABLE_CSS} aria-label={TABLE_CONTENT_ARIA_LABEL}>
          <EuiDescriptionList type="column" listItems={listItems} compressed />
        </div>
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          data-test-subj="significantEventsAppDeleteTableItemsModalCancelButton"
          onClick={onCancel}
          disabled={isLoading}
        >
          {CANCEL_BUTTON_LABEL}
        </EuiButtonEmpty>
        <EuiButton
          data-test-subj="significantEventsAppDeleteTableItemsModalDeleteButton"
          color={reversibleAction ? 'primary' : 'danger'}
          onClick={onConfirm}
          {...getEbtProps({
            action: confirmEbtAction,
            element: NIGHTSHIFT_EBT_ELEMENTS.KNOWLEDGE_INDICATOR_DELETE_MODAL,
          })}
          isLoading={isLoading}
          fill
        >
          {reversibleAction?.confirmLabel ?? DELETE_BUTTON_LABEL}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}

const DELETE_BUTTON_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.deleteTableItemsModal.confirmButtonLabel',
  { defaultMessage: 'Delete' }
);

const MODAL_ARIA_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.deleteTableItemsModal.euiModal.deleteTableItemsModalLabel',
  {
    defaultMessage: 'Delete items modal',
  }
);

const CONSEQUENCE_MESSAGE = i18n.translate(
  'xpack.nightshift.knowledge.deleteTableItemsModal.consequenceMessage',
  {
    defaultMessage: 'This will permanently delete the selected items.',
  }
);

const WARNING_MESSAGE = i18n.translate(
  'xpack.nightshift.knowledge.deleteTableItemsModal.warningMessage',
  {
    defaultMessage: 'This action cannot be undone.',
  }
);

const TABLE_CONTENT_ARIA_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.deleteTableItemsModal.tableContentAriaLabel',
  {
    defaultMessage: 'List of items to delete',
  }
);

const CANCEL_BUTTON_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.deleteTableItemsModal.cancelButton',
  {
    defaultMessage: 'Cancel',
  }
);

const MODAL_TABLE_CSS = css`
  max-height: 300px;
  overflow: auto;
`;
