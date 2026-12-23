/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentServiceStartContract } from '@kbn/agent-builder-browser/attachments';
import type { CoreStart } from '@kbn/core/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import { lazy } from 'react';
import { SLO_DEFINITION_ATTACHMENT_TYPE } from '../../common/agent_builder/slo_definition_attachment';
import type { SLORepositoryClient } from '../types';
import type { LazyWithContextProviders } from '../utils/get_lazy_with_context_providers';
import { createSloDefinitionAttachmentDefinition } from './slo_definition_attachment_definition';

interface Params {
  attachments: AttachmentServiceStartContract;
  core: CoreStart;
  licensing: LicensingPluginStart;
  sloClient: SLORepositoryClient;
  lazyWithContextProviders: LazyWithContextProviders;
}

/** Registers the SLO card in Agent Builder. Import it lazily to keep it out of the page-load bundle. */
export const registerSloDefinitionAttachment = ({
  attachments,
  core,
  licensing,
  sloClient,
  lazyWithContextProviders,
}: Params): void => {
  attachments.addAttachmentType(
    SLO_DEFINITION_ATTACHMENT_TYPE,
    createSloDefinitionAttachmentDefinition({
      core,
      licensing,
      sloClient,
      InlineContent: lazyWithContextProviders(
        lazy(() => import('./slo_definition_inline_content')),
        { spinnerSize: 'm' }
      ),
      CanvasContent: lazyWithContextProviders(
        lazy(() => import('./slo_definition_canvas_content')),
        { spinnerSize: 'm' }
      ),
    })
  );
};
