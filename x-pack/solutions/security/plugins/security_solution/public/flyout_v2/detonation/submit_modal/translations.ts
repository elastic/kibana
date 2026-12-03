/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const t = (key: string, defaultMessage: string) =>
  i18n.translate(`xpack.securitySolution.flyoutV2.detonation.submitModal.${key}`, {
    defaultMessage,
  });

export const MODAL_TITLE = t('title', 'Submit for detonation');
export const MODAL_DESCRIPTION = t(
  'description',
  'Run the sample in an isolated sandbox and get a behavior report with a verdict.'
);
export const DEFEND_BANNER_TEXT = t(
  'defendBannerText',
  'This runs on Elastic Defend as part of the Complete Detection suite.'
);
export const FILE_NAME = t('fileName', 'File name');
export const SHA_256 = t('sha256', 'SHA-256');
export const HOST = t('host', 'Host');
export const REMOVE = t('remove', 'Remove');
export const CANCEL = t('cancel', 'Cancel');
export const SUBMIT = t('submit', 'Submit');
export const ADVANCED_OPTIONS = t('advancedOptions', 'Advanced options');
export const OPERATING_SYSTEM = t('operatingSystem', 'Operating System');
export const COPY_SHA = t('copySha', 'Copy SHA-256');
export const ALREADY_DETONATED_TITLE = t(
  'alreadyDetonatedTitle',
  'This file has already been detonated'
);
export const ALREADY_DETONATED_TEXT = t(
  'alreadyDetonatedText',
  'There is an existing malware analysis for this file.'
);
export const SEE_ANALYSIS = t('seeAnalysis', 'See analysis');
export const SAMPLE_SOURCE = t('sampleSource', 'Sample');
export const SOURCE_UPLOAD = t('sourceUpload', 'Upload a file');
export const SOURCE_URL = t('sourceUrl', 'URL');
export const UPLOAD_PROMPT = t('uploadPrompt', 'Select or drag and drop a file');
export const URL_LABEL = t('urlLabel', 'Sample URL');
export const URL_PLACEHOLDER = t('urlPlaceholder', 'https://example.com/sample.exe');
export const PROCESSING_TIME = t('processingTime', 'Processing can take up to 10 minutes.');
