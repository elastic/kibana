/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { IntegrationsCatalog } from './integrations_catalog';
import * as i18n from './translations';

export interface AddDataModalProps {
  onClose: () => void;
}

const MODAL_MAX_WIDTH = 900;

const modalCss = css`
  width: min(${MODAL_MAX_WIDTH}px, calc(100vw - 48px));
`;

/** The integrations catalog in a modal; it closes itself when the user leaves for an integration. */
export const AddDataModal: React.FC<AddDataModalProps> = ({ onClose }) => {
  const titleId = useGeneratedHtmlId({ prefix: 'alertZeroAddDataModalTitle' });

  return (
    <EuiModal
      onClose={onClose}
      aria-labelledby={titleId}
      maxWidth={MODAL_MAX_WIDTH}
      css={modalCss}
      data-test-subj="alertZeroAddDataModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>{i18n.MODAL_TITLE}</EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <IntegrationsCatalog onNavigate={onClose} />
      </EuiModalBody>
    </EuiModal>
  );
};
