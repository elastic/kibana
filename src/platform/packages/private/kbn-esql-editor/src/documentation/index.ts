/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import type { LanguageDocumentationSections } from '@kbn/language-documentation';

/** Loads the ES|QL documentation sections in their own chunk. */
export const getESQLDocsSections = async (): Promise<LanguageDocumentationSections> => {
  const {
    sourceCommands,
    processingCommands,
    initialSection,
    scalarFunctions,
    aggregationFunctions,
    timeseriesAggregationFunctions,
    groupingFunctions,
    operators,
  } = await import('./esql_documentation_sections');
  return {
    groups: [
      {
        label: i18n.translate('esqlEditor.esqlSections.initialSectionLabel', {
          defaultMessage: 'ES|QL',
        }),
        items: [],
      },
      sourceCommands,
      processingCommands,
      scalarFunctions,
      aggregationFunctions,
      timeseriesAggregationFunctions,
      groupingFunctions,
      operators,
    ],
    initialSection,
  };
};
