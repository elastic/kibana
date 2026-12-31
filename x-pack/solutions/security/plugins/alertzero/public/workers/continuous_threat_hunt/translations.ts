/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const THREAT_INTEL_SUPPLY_SECTION_TITLE = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.sectionTitle',
  { defaultMessage: 'Threat intel supply' }
);

export const THREAT_INTEL_SUPPLY_SECTION_SUBTITLE = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.sectionSubtitle',
  {
    defaultMessage: 'These workflows maintain the threat reports that the Hunt Watch searches.',
  }
);

export const THREAT_INTEL_SUPPLY_INGEST_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.ingestLabel',
  { defaultMessage: 'Ingest threat feeds' }
);

export const THREAT_INTEL_SUPPLY_ENRICH_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.enrichLabel',
  { defaultMessage: 'Enrich threat report' }
);

export const THREAT_INTEL_SUPPLY_ATTRIBUTE_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.attributeLabel',
  { defaultMessage: 'Attribute alerts to reports' }
);

export const THREAT_INTEL_SUPPLY_SCOPE_DEPLOYMENT = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.scopeDeployment',
  { defaultMessage: 'Deployment' }
);

export const THREAT_INTEL_SUPPLY_SCOPE_SPACE = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.scopeSpace',
  { defaultMessage: 'This space' }
);

export const THREAT_INTEL_SUPPLY_ON = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.on',
  { defaultMessage: 'On' }
);

export const THREAT_INTEL_SUPPLY_OFF = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.off',
  { defaultMessage: 'Off' }
);

export const THREAT_INTEL_SUPPLY_IN_USE_ELSEWHERE = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.inUseElsewhere',
  { defaultMessage: 'In use in other spaces' }
);

export const THREAT_INTEL_SUPPLY_RESTORE_LABEL = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.restoreLabel',
  { defaultMessage: 'Restore threat intel supply' }
);

export const THREAT_INTEL_SUPPLY_DRIFT_MESSAGE = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.driftMessage',
  {
    defaultMessage:
      'Hunt Watch is on, but one or more threat intel supply workflows are off. Restore supply, or turn Hunt off.',
  }
);

export const THREAT_INTEL_SUPPLY_HARD_GATE_EMBEDDING = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.hardGateEmbedding',
  {
    defaultMessage:
      'Hunt Watch needs Machine Learning embedding support for threat intel report supply. Finish ML and threat intel setup before turning Hunt on.',
  }
);

export const THREAT_INTEL_SUPPLY_HARD_GATE_BLOCKED = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.hardGateBlocked',
  {
    defaultMessage:
      'Threat intel reports are not ready in this deployment. Finish threat intel bootstrap before turning Hunt on.',
  }
);

export const THREAT_INTEL_SUPPLY_HARD_GATE_UNMANAGED = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.hardGateUnmanaged',
  {
    defaultMessage:
      'The threat reports index (.kibana-threat-reports) exists without its template. Back up any reports you want to keep (see the Elasticsearch reindex API at https://www.elastic.co/docs/api/doc/elasticsearch/operation/operation-reindex), then delete the index and restart Kibana to recreate it before turning Hunt on.',
  }
);

export const THREAT_INTEL_SUPPLY_STATUS_ERROR = i18n.translate(
  'xpack.alertzero.watches.settings.threatIntelSupply.statusError',
  {
    defaultMessage:
      'Unable to check threat intel supply readiness. Retry later, or refresh the page before turning Hunt on.',
  }
);

export const HUNT_INDEX_COVERAGE_TITLE = i18n.translate(
  'xpack.alertzero.watches.settings.huntIndexCoverage.title',
  { defaultMessage: "Hunt Watch cannot read part of this space's default data view" }
);

export const HUNT_INDEX_COVERAGE_GUIDANCE_STATEFUL = i18n.translate(
  'xpack.alertzero.watches.settings.huntIndexCoverage.guidanceStateful',
  {
    defaultMessage:
      "The worker's built-in role reads the standard Elastic Agent and Beats patterns only. Remove other patterns from securitySolution:defaultIndex or route their data into a covered data stream.",
  }
);

export const HUNT_INDEX_COVERAGE_GUIDANCE_STATEFUL_REMOTE = i18n.translate(
  'xpack.alertzero.watches.settings.huntIndexCoverage.guidanceStatefulRemote',
  {
    defaultMessage:
      'Cross-cluster patterns need an Elasticsearch version whose alertzero_threat_hunt role includes remote indices.',
  }
);

export const HUNT_INDEX_COVERAGE_GUIDANCE_SERVERLESS = i18n.translate(
  'xpack.alertzero.watches.settings.huntIndexCoverage.guidanceServerless',
  {
    defaultMessage:
      "The worker's built-in role reads the standard Elastic Agent and Beats patterns only, in this project and in linked Security projects. Linked projects of other types are not searched. A <project>:<pattern> entry is searched only when this space's project routing includes that project. Remove other patterns from securitySolution:defaultIndex or route their data into a covered data stream.",
    // `<project>:<pattern>` is literal text, not a rich-text tag.
    ignoreTag: true,
  }
);
