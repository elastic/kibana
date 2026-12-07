/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { getWikiEntityTypeLabel, getWikiEntityTypeSingularLabel } from './entity_type_labels';
import type { KnowledgeNodeKind } from './knowledge_graph';

/** "Alerts", "Runbooks / decision trees": how a kind is named in lists and facets. */
export const getKindLabel = (kind: KnowledgeNodeKind): string => {
  switch (kind) {
    case 'memory':
      return i18n.translate('xpack.nightshift.knowledge.kind.memoryLabel', {
        defaultMessage: 'Memory',
      });
    case 'decision_tree':
      return i18n.translate('xpack.nightshift.knowledge.kind.decisionTreeLabel', {
        defaultMessage: 'Runbooks / decision trees',
      });
    default:
      return getWikiEntityTypeLabel(kind);
  }
};

/** "Alert", "Decision tree": one of the kind. */
export const getKindSingularLabel = (kind: KnowledgeNodeKind): string => {
  switch (kind) {
    case 'memory':
      return i18n.translate('xpack.nightshift.knowledge.kind.memorySingularLabel', {
        defaultMessage: 'Memory',
      });
    case 'decision_tree':
      return i18n.translate('xpack.nightshift.knowledge.kind.decisionTreeSingularLabel', {
        defaultMessage: 'Decision tree',
      });
    default:
      return getWikiEntityTypeSingularLabel(kind);
  }
};
