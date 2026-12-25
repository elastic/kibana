/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ServiceGroupingSource } from '../../../../common/service_map';

// Each strategy has two names: one that stands on its own, and one that sits mid-sentence.
// Translations can differ in more than case, so neither is derived from the other.

/** The name of a strategy on its own, as in the Grouping select's options and value. */
export const getStrategyLabel = (source: ServiceGroupingSource): string => {
  switch (source) {
    case 'savedGroups':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.savedGroups', {
        defaultMessage: 'Service groups',
      });
    case 'service.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.serviceNamespace', {
        defaultMessage: 'service.namespace',
      });
    case 'kubernetes.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.kubernetesNamespace', {
        defaultMessage: 'kubernetes.namespace',
      });
    case 'namePrefix':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.namePrefix', {
        defaultMessage: 'Name prefix',
      });
    case 'calls':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.calls', {
        defaultMessage: 'Calls between services',
      });
  }
};

/** The name of a strategy mid-sentence, as in the map's count line ("…, by name prefix"). */
export const getStrategyLabelInSentence = (source: ServiceGroupingSource): string => {
  switch (source) {
    case 'savedGroups':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.savedGroups', {
        defaultMessage: 'service groups',
      });
    case 'service.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.serviceNamespace', {
        defaultMessage: 'service.namespace',
      });
    case 'kubernetes.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.kubernetesNamespace', {
        defaultMessage: 'kubernetes.namespace',
      });
    case 'namePrefix':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.namePrefix', {
        defaultMessage: 'name prefix',
      });
    case 'calls':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.calls', {
        defaultMessage: 'calls between services',
      });
  }
};
