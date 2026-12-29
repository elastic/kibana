/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React from 'react';
import type { ComponentProps } from 'react';
import { i18n } from '@kbn/i18n';
import { LanguageDocumentationFlyout } from '@kbn/language-documentation';
import { getESQLDocsSections } from '.';

const flyoutTitle = i18n.translate('esqlEditor.documentationFlyout.title', {
  defaultMessage: 'ES|QL quick reference',
});

const linkToDocumentationLabel = i18n.translate('esqlEditor.documentationFlyout.linkLabel', {
  defaultMessage: 'View full ES|QL documentation',
});

type ESQLDocumentationFlyoutProps = Omit<
  ComponentProps<typeof LanguageDocumentationFlyout>,
  | 'loadSections'
  | 'title'
  | 'linkToDocumentationLabel'
  | 'searchInDescription'
  | 'className'
  | 'data-test-subj'
>;

// Functional tests, Scout, Discover's flyout dismissal and the Security timeline styles select on it.
const FLYOUT_ID = 'esqlInlineDocumentationFlyout';

/** The language documentation flyout with the ES|QL sections and strings. */
export const ESQLDocumentationFlyout = (props: ESQLDocumentationFlyoutProps) => (
  <LanguageDocumentationFlyout
    {...props}
    loadSections={getESQLDocsSections}
    title={flyoutTitle}
    linkToDocumentationLabel={linkToDocumentationLabel}
    searchInDescription
    className={FLYOUT_ID}
    data-test-subj={FLYOUT_ID}
  />
);
