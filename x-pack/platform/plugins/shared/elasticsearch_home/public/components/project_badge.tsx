/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiTitle } from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useHomeServices } from '../context';

export const ProjectBadge = () => {
  const { cloud } = useHomeServices();
  // Project name and type are only present on serverless.
  if (cloud?.isServerlessEnabled !== true) {
    return null;
  }

  const projectName =
    cloud?.serverless.projectName ??
    i18n.translate('xpack.elasticsearchHome.integratedHome.projectNamePlaceholderDescription', {
      defaultMessage: 'Project',
    });
  const projectTypeIcon: IconType = (() => {
    switch (cloud?.serverless.projectType) {
      case 'observability':
        return 'logoObservability';
      case 'security':
        return 'logoSecurity';
      case 'vectordb':
        return 'logoVectorDB';
      default:
        return 'logoElasticsearch';
    }
  })();

  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="m"
      responsive={false}
      data-test-subj="elasticsearchHomeProjectBadge"
    >
      <EuiFlexItem grow={false}>
        <EuiIcon type={projectTypeIcon} size="xl" aria-hidden="true" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiTitle size="xs" data-test-subj="elasticsearchHomeProjectName">
          <p>{projectName}</p>
        </EuiTitle>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
