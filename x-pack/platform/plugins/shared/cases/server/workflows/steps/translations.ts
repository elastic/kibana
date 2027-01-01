/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { MAX_OBSERVABLE_IDS_IN_ERROR } from '../../../common/constants';

export const UPDATE_CASE_FAILED_MESSAGE = (caseId: string) =>
  i18n.translate('xpack.cases.workflowSteps.updateCase.error.caseCouldNotBeUpdated', {
    defaultMessage: 'Case "{caseId}" could not be updated.',
    values: { caseId },
  });

export const UPDATE_CASES_FAILED_MESSAGE = (caseId: string, errorMessage: string) =>
  i18n.translate('xpack.cases.workflowSteps.updateCases.error.someCasesCouldNotBeUpdated', {
    defaultMessage: 'Some cases could not be updated: {caseId}. Reason: {errorMessage}',
    values: { caseId, errorMessage },
  });

export const DELETE_CASES_FAILED_MESSAGE = (caseIds: string[], errorMessage: string) =>
  i18n.translate('xpack.cases.workflowSteps.deleteCases.error.casesCouldNotBeDeleted', {
    defaultMessage: 'Cases could not be deleted: {caseIds}. Reason: {errorMessage}',
    values: { caseIds: caseIds.join(', '), errorMessage },
  });

export const DELETE_ATTACHMENTS_FAILED_MESSAGE = (
  caseId: string,
  ids: string[],
  errorMessage: string
) =>
  i18n.translate('xpack.cases.workflowSteps.deleteAttachments.error.attachmentsCouldNotBeDeleted', {
    defaultMessage:
      'Attachments could not be deleted on case "{caseId}": {ids}. Reason: {errorMessage}',
    values: { caseId, ids: ids.join(', '), errorMessage },
  });

export const BULK_DELETE_OBSERVABLES_FAILED_MESSAGE = (
  caseId: string,
  observableIds: string[],
  errorMessage: string
) =>
  i18n.translate(
    'xpack.cases.workflowSteps.bulkDeleteObservables.error.observablesCouldNotBeDeleted',
    {
      defaultMessage:
        'Observables could not be deleted on case "{caseId}": {observableIds}{moreCount, plural, =0 {} other { and # more}}. Reason: {errorMessage}',
      values: {
        caseId,
        observableIds: observableIds.slice(0, MAX_OBSERVABLE_IDS_IN_ERROR).join(', '),
        moreCount: Math.max(0, observableIds.length - MAX_OBSERVABLE_IDS_IN_ERROR),
        errorMessage,
      },
    }
  );

export const SET_CUSTOM_FIELD_FAILED_MESSAGE = (caseId: string, fieldName: string) =>
  i18n.translate(
    'xpack.cases.workflowSteps.setCustomField.error.caseCustomFieldCouldNotBeUpdated',
    {
      defaultMessage: 'Custom field "{fieldName}" on case "{caseId}" could not be updated.',
      values: { caseId, fieldName },
    }
  );

export const SET_EXTENDED_FIELDS_FAILED_MESSAGE = (caseId: string, errorMessage: string) =>
  i18n.translate(
    'xpack.cases.workflowSteps.setExtendedFields.error.extendedFieldsCouldNotBeUpdated',
    {
      defaultMessage:
        'Extended fields on case "{caseId}" could not be updated. Reason: {errorMessage}',
      values: { caseId, errorMessage },
    }
  );

export const INPUT_RENDERED_TO_NOTHING_MESSAGE = (inputName: string) =>
  i18n.translate('xpack.cases.workflowSteps.getAllObservables.error.inputRenderedToNothing', {
    defaultMessage:
      '"{inputName}" is set, but its template rendered to nothing. Remove it to read the observables without this filter.',
    values: { inputName },
  });

export const FIND_SIMILAR_CASES_FAILED_MESSAGE = (caseId: string) =>
  i18n.translate('xpack.cases.workflowSteps.findSimilarCases.error.similarCasesCouldNotBeFound', {
    defaultMessage: 'Similar cases could not be found for case "{caseId}".',
    values: { caseId },
  });
