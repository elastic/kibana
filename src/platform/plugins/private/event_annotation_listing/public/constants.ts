/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

export const EVENT_ANNOTATION_APP_NAME = 'annotations';
export const ANNOTATION_LANDING_PAGE_TEST_SUBJECT = 'eventAnnotationLandingPage';

export const ANNOTATION_GROUPS_TAB_TITLE = i18n.translate(
  'eventAnnotationListing.listingViewTitle',
  { defaultMessage: 'Annotation groups' }
);

export const CREATE_ANNOTATION_GROUP_ERROR_TITLE = i18n.translate(
  'eventAnnotationListing.createAnnotationErrorTitle',
  { defaultMessage: 'Error creating annotation group' }
);
