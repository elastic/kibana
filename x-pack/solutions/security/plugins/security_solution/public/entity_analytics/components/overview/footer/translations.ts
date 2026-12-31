/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const OVERVIEW_FOOTER_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.ariaLabel',
  {
    defaultMessage: 'Data status',
  }
);

export const UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.unavailable',
  {
    defaultMessage: 'Unavailable',
  }
);

export const RISK_SCORING_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.riskScoring.title',
  {
    defaultMessage: 'Risk scoring',
  }
);
export const NO_ENTITIES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.riskScoring.noEntities',
  {
    defaultMessage: 'No entities yet',
  }
);
export const scoredEntities = (scored: number, total: number) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.overview.footer.riskScoring.scoredEntities',
    {
      defaultMessage:
        '{scored, number} of {total, plural, one {# entity} other {# entities}} scored',
      values: { scored, total },
    }
  );
export const CONFIGURE_RISK_SCORING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.riskScoring.configure',
  {
    defaultMessage: 'Configure risk scoring',
  }
);

export const ENTITY_RESOLUTION_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.entityResolution.title',
  {
    defaultMessage: 'Entity resolution',
  }
);
export const recordsToEntities = (records: number, entities: number) =>
  i18n.translate(
    `xpack.securitySolution.entityAnalytics.overview.footer.entityResolution.recordsToEntities`,
    {
      defaultMessage:
        '{records, plural, one {# record} other {# records}} → {entities, plural, one {# entity} other {# entities}}',
      values: { records, entities },
    }
  );
export const RESOLVE_IN_SETTINGS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.entityResolution.resolveInSettings',
  {
    defaultMessage: 'Resolve in settings',
  }
);
export const RESOLVE_WITH_AI = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.entityResolution.resolveWithAi',
  {
    defaultMessage: 'Resolve with AI',
  }
);

export const RISK_ENGINE_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.title',
  {
    defaultMessage: 'Risk engine',
  }
);
export const ranAt = (time: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.ran', {
    defaultMessage: 'Ran {time}',
    values: { time },
  });
export const lastRanAt = (time: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.lastRan', {
    defaultMessage: 'Last ran {time}',
    values: { time },
  });
export const lastRunFailedAt = (time: string) =>
  i18n.translate(
    'xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.lastRunFailed',
    {
      defaultMessage: 'Last run failed {time}',
      values: { time },
    }
  );
export const lastRunHadErrorsAt = (time: string) =>
  i18n.translate(
    `xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.lastRunHadErrors`,
    {
      defaultMessage: 'Last run had errors {time}',
      values: { time },
    }
  );
export const NEVER_RAN = i18n.translate(
  `xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.neverRan`,
  {
    defaultMessage: "Hasn't run yet",
  }
);
export const NOT_RUNNING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.notRunning',
  {
    defaultMessage: 'Not running',
  }
);
export const CHECK_ENGINE_STATUS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.riskEngine.checkStatus',
  {
    defaultMessage: 'Check engine status',
  }
);

export const DATA_SOURCES_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.dataSources.title',
  {
    defaultMessage: 'Data sources',
  }
);
export const NO_DATA_SOURCES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.dataSources.none',
  {
    defaultMessage: 'No data sources',
  }
);
export const OTHER_DATA_SOURCES = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.dataSources.other',
  {
    defaultMessage: 'Other data sources',
  }
);
export const moreDataSources = (count: number) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.footer.dataSources.moreAria', {
    defaultMessage: '{count, plural, one {# more data source} other {# more data sources}}',
    values: { count },
  });
export const ADD_INTEGRATIONS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.footer.dataSources.addIntegrations',
  {
    defaultMessage: 'Add integrations',
  }
);
