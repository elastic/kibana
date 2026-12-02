/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

// Kept as a literal rather than `ALERTZERO_PLUGIN_NAME`: the i18n extractor only reads
// string literals, so a constant reference here would silently drop the message.
export const BRAND_TITLE = i18n.translate('xpack.alertzero.chrome.brand', {
  defaultMessage: 'AlertZero',
});

export const NAV_ESCALATIONS = i18n.translate('xpack.alertzero.chrome.nav.escalations', {
  defaultMessage: 'Escalations',
});

export const NAV_WATCHES = i18n.translate('xpack.alertzero.chrome.nav.watches', {
  defaultMessage: 'Watches',
});

export const NAV_HUNT_LIBRARY = i18n.translate('xpack.alertzero.chrome.nav.huntLibrary', {
  defaultMessage: 'Hunt library',
});

export const SECURITY_BREADCRUMB = i18n.translate(
  'xpack.alertzero.chrome.breadcrumbs.securityLabel',
  { defaultMessage: 'Security' }
);
