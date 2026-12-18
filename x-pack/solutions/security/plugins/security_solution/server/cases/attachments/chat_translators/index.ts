/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CasesServerSetup } from '@kbn/cases-plugin/server';
import type { ExperimentalFeatures } from '../../../../common/experimental_features';
import { finalizeSecurityAlertCandidates, securityAlertsChatTranslator } from './alerts_translator';
import { createAttackDiscoveryChatTranslator } from './attack_discovery_translator';
import { createEntityChatTranslator } from './entity_translator';
import { investigationSubjectChatTranslator } from './investigation_subject_translator';
import { significantSecurityEventChatTranslator } from './significant_security_event_translator';

export const registerSecurityChatAttachmentTranslators = (
  attachmentFramework: CasesServerSetup['attachmentFramework'],
  experimentalFeatures: ExperimentalFeatures
): void => {
  attachmentFramework.registerChatAttachmentTranslator(securityAlertsChatTranslator);
  attachmentFramework.registerChatAttachmentTranslator(investigationSubjectChatTranslator);
  attachmentFramework.registerChatAlertFinalizer(finalizeSecurityAlertCandidates);
  attachmentFramework.registerChatAttachmentTranslator(
    createAttackDiscoveryChatTranslator({
      attackAttachmentsEnabled: experimentalFeatures.attackAttachments,
    })
  );
  attachmentFramework.registerChatAttachmentTranslator(
    createEntityChatTranslator({
      entityAttachmentsEnabled: experimentalFeatures.entityAttachmentsEnabled,
    })
  );
  attachmentFramework.registerChatAttachmentTranslator(significantSecurityEventChatTranslator);
};
