/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const getWikiNotEnabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.wikiNotEnabled', {
    defaultMessage: 'Wiki is not enabled',
  });

export const getMemoryNotEnabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.memoryNotEnabled', {
    defaultMessage: 'Semantic Memory is not enabled',
  });

export const getDecisionTreesNotEnabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.decisionTreesNotEnabled', {
    defaultMessage: 'Decision trees are not enabled',
  });

export const getMemoryChangedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.memoryChanged', {
    defaultMessage: 'The memory changed while you were reviewing it. Reload and try again.',
  });

export const getWikiPageNotFoundMessage = (id: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.wikiPageNotFound', {
    defaultMessage: 'Wiki page {id} was not found',
    values: { id },
  });

export const getMemoryPageNotFoundMessage = (id: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.memoryPageNotFound', {
    defaultMessage: 'Semantic Memory page {id} was not found',
    values: { id },
  });

export const getDecisionTreeNotFoundMessage = (symptom: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.decisionTreeNotFound', {
    defaultMessage: 'Decision tree {symptom} was not found',
    values: { symptom },
  });

export const getWorkflowsManagementUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.workflowsManagementUnavailable', {
    defaultMessage: 'Workflows management is not available',
  });

export const getBackingWorkflowMissingMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.backingWorkflowMissing', {
    defaultMessage: 'The backing workflow is missing. Open the automation and use Repair.',
  });

export const getAlertLookupUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.alertLookupUnavailable', {
    defaultMessage: 'Alert lookup is unavailable',
  });
