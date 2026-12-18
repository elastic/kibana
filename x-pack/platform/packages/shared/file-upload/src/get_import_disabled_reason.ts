/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { UploadStatus } from '../file_upload_manager';

/** Returns a message explaining why import is blocked by invalid JSON, or undefined if it isn't. */
export const getImportDisabledReason = ({
  mappingsJsonValid,
  settingsJsonValid,
  invalidPipelineFileNames,
}: Pick<UploadStatus, 'mappingsJsonValid' | 'settingsJsonValid' | 'invalidPipelineFileNames'>):
  | string
  | undefined => {
  if (mappingsJsonValid === false) {
    return i18n.translate('xpack.fileUpload.importDisabledCallout.invalidMappings', {
      defaultMessage: 'The mappings under Advanced options are not valid JSON.',
    });
  }
  if (settingsJsonValid === false) {
    return i18n.translate('xpack.fileUpload.importDisabledCallout.invalidSettings', {
      defaultMessage: 'The index settings under Advanced options are not valid JSON.',
    });
  }
  if (invalidPipelineFileNames.length > 0) {
    return i18n.translate('xpack.fileUpload.importDisabledCallout.invalidPipeline', {
      defaultMessage:
        '{count, plural, one {The pipeline for {fileNames} is} other {The pipelines for {fileNames} are}} not valid JSON.',
      values: {
        count: invalidPipelineFileNames.length,
        fileNames: new Intl.ListFormat(i18n.getLocale(), { type: 'conjunction' }).format(
          invalidPipelineFileNames
        ),
      },
    });
  }
  return undefined;
};
