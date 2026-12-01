/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_SUPPORTED_SPACE_ID } from '@kbn/nightshift-shared';

export const getSourceQueryUncheckableMessage = (id: string) =>
  i18n.translate('xpack.nightshiftSources.sourceQueryUncheckable', {
    defaultMessage: 'Cannot read source {id}: its query cannot be checked',
    values: { id },
  });

export const getSourceDataUncheckableMessage = (id: string) =>
  i18n.translate('xpack.nightshiftSources.sourceDataUncheckable', {
    defaultMessage: 'Cannot read source {id}: its data cannot be checked for this user',
    values: { id },
  });

export const getSourceNotReadableMessage = (id: string) =>
  i18n.translate('xpack.nightshiftSources.sourceNotReadable', {
    defaultMessage: 'Cannot read source {id}',
    values: { id },
  });

export const getViewNameExhaustedMessage = () =>
  i18n.translate('xpack.nightshiftSources.viewNameExhausted', {
    defaultMessage: 'Could not allocate a unique source view name',
  });

export const getSourceNotFoundMessage = (id: string) =>
  i18n.translate('xpack.nightshiftSources.sourceNotFound', {
    defaultMessage: 'Source {id} not found',
    values: { id },
  });

export const getViewWriteFailedMessage = (name: string, reason: string) =>
  i18n.translate('xpack.nightshiftSources.viewWriteFailed', {
    defaultMessage: 'Failed to write ES|QL view "{name}": {reason}',
    values: { name, reason },
  });

export const getViewReadFailedMessage = (name: string, reason: string) =>
  i18n.translate('xpack.nightshiftSources.viewReadFailed', {
    defaultMessage: 'Failed to read ES|QL view "{name}": {reason}',
    values: { name, reason },
  });

export const getViewDeleteFailedMessage = (name: string, reason: string) =>
  i18n.translate('xpack.nightshiftSources.viewDeleteFailed', {
    defaultMessage: 'Failed to delete ES|QL view "{name}": {reason}',
    values: { name, reason },
  });

export const getQueryNotExecutableMessage = (reason: string) =>
  i18n.translate('xpack.nightshiftSources.queryNotExecutable', {
    defaultMessage: 'ES|QL query cannot be executed: {reason}',
    values: { reason },
  });

export const getUnsupportedSpaceMessage = () =>
  i18n.translate('xpack.nightshiftSources.unsupportedSpace', {
    defaultMessage: 'Nightshift is only available in the "{spaceId}" space.',
    values: { spaceId: NIGHTSHIFT_SUPPORTED_SPACE_ID },
  });
