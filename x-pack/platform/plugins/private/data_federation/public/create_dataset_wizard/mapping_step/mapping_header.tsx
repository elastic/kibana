/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DocLinksStart } from '@kbn/core-doc-links-browser';

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';

export type PreviewMode = 'inline' | 'flyout' | 'integrated';

export interface MappingHeaderProps {
  docLinks: DocLinksStart;
  previewMode: PreviewMode;
  onPreviewModeChange: (mode: PreviewMode) => void;
}

const PREVIEW_MODE_OPTIONS = [
  {
    id: 'inline' as const,
    label: '2 column',
    iconType: 'alignRight',
  },
  {
    id: 'flyout' as const,
    label: 'Flyout',
    iconType: 'menuRight',
  },
  {
    id: 'integrated' as const,
    label: 'Integrated',
    iconType: 'list',
  },
];

export function MappingHeader({ docLinks, previewMode, onPreviewModeChange }: MappingHeaderProps) {
  const datasetMappingsDocLink = docLinks.links.dataFederation.datasetMappings;

  return (
    <>
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="m">
            <h3>
              {i18n.translate('xpack.dataFederation.createDatasetWizard.schemaMappingsTitle', {
                defaultMessage: 'Schema',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend="Preview layout"
            buttonSize="compressed"
            options={PREVIEW_MODE_OPTIONS}
            idSelected={previewMode}
            onChange={(id) => onPreviewModeChange(id as PreviewMode)}
            data-test-subj="dataFederationPreviewModeToggle"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued">
        <p>
          {i18n.translate('xpack.dataFederation.createDatasetWizard.schemaMappingsDescription', {
            defaultMessage:
              'Choose how to build the schema. Let Elastic infer some or all fields at query time, or define exactly which fields are available to query.',
          })}{' '}
          <EuiLink
            href={datasetMappingsDocLink}
            target="_blank"
            rel="noopener noreferrer"
            data-test-subj="createDatasetWizardSchemaMappingsLearnMore"
          >
            {createDatasetWizardStrings.learnMore}
          </EuiLink>
        </p>
      </EuiText>
    </>
  );
}
