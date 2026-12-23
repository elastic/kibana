/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Attachment } from '@kbn/agent-builder-common/attachments';
import type {
  SLO_DEFINITION_ATTACHMENT_TYPE,
  SloDefinitionAttachmentData,
} from '../../common/agent_builder/slo_definition_attachment';

export type SloDefinitionAttachment = Attachment<
  typeof SLO_DEFINITION_ATTACHMENT_TYPE,
  SloDefinitionAttachmentData
>;
