/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AnnotationType } from '../../common/annotations';

export const annotationTypeLabel = (type: AnnotationType): string => {
  switch (type) {
    case 'deployment':
      return i18n.translate('xpack.digitalExperience.annotations.type.deployment', {
        defaultMessage: 'Deployment',
      });
    case 'outage':
      return i18n.translate('xpack.digitalExperience.annotations.type.outage', {
        defaultMessage: 'Outage',
      });
    case 'campaign':
      return i18n.translate('xpack.digitalExperience.annotations.type.campaign', {
        defaultMessage: 'Campaign',
      });
    case 'holiday':
      return i18n.translate('xpack.digitalExperience.annotations.type.holiday', {
        defaultMessage: 'Holiday',
      });
  }
};
