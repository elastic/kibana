/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ActionButtonType,
  type ActionButton,
  type AttachmentRenderProps,
  type AttachmentUIDefinition,
  type HeaderBadge,
} from '@kbn/agent-builder-browser/attachments';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import { sloFeatureId } from '@kbn/observability-plugin/common';
import { ALL_VALUE } from '@kbn/slo-constants';
import { paths } from '@kbn/slo-shared-plugin/common/locators/paths';
import React, { type ComponentType } from 'react';
import type { SLORepositoryClient } from '../types';
import { createUnwrappingSloClient } from '../utils/unwrap_slo_client';
import { createSloDefinitionSaver } from './save_slo_definition';
import type { SloDefinitionAttachment } from './types';

type ContentComponent = ComponentType<AttachmentRenderProps<SloDefinitionAttachment>>;

interface SloDefinitionAttachmentDefinitionServices {
  core: CoreStart;
  licensing: LicensingPluginStart;
  sloClient: SLORepositoryClient;
  InlineContent: ContentComponent;
  CanvasContent: ContentComponent;
}

const NOT_SAVED_BADGE: HeaderBadge = {
  label: i18n.translate('xpack.slo.agentBuilder.sloDefinition.notSavedBadge', {
    defaultMessage: 'Not saved',
  }),
  color: 'primary',
  iconType: 'save',
};

/** Creates the Agent Builder card for an SLO definition, saved through the SLO API from its buttons. */
export const createSloDefinitionAttachmentDefinition = ({
  core,
  licensing,
  sloClient,
  InlineContent,
  CanvasContent,
}: SloDefinitionAttachmentDefinitionServices): AttachmentUIDefinition<SloDefinitionAttachment> => {
  const { application, http, notifications, overlays } = core;
  const saver = createSloDefinitionSaver({
    sloClient: createUnwrappingSloClient(sloClient),
    toasts: notifications.toasts,
    overlays,
  });

  // Unknown until the first license is fetched: the SLO API still enforces it on save.
  let isLicenseInsufficient = false;
  licensing.license$.subscribe((license) => {
    isLicenseInsufficient = !(
      license.isAvailable &&
      license.isActive &&
      license.hasAtLeast('platinum')
    );
  });

  const getDisabledReason = (): string | undefined => {
    if (!application.capabilities[sloFeatureId]?.write) {
      return i18n.translate('xpack.slo.agentBuilder.sloDefinition.missingPrivilegeReason', {
        defaultMessage: 'You need the SLO write privilege to save this SLO.',
      });
    }
    if (isLicenseInsufficient) {
      return i18n.translate('xpack.slo.agentBuilder.sloDefinition.missingLicenseReason', {
        defaultMessage: 'You need a Platinum license to save this SLO.',
      });
    }
    return undefined;
  };

  return {
    getLabel: (attachment) => attachment.data.definition.name,
    getIcon: () => 'chartGauge',
    getHeader: ({ attachment }) => ({
      icon: 'chartGauge',
      badges: saver.getTargetSloId(attachment) === undefined ? [NOT_SAVED_BADGE] : undefined,
    }),

    renderInlineContent: (props) => <InlineContent {...props} />,
    renderCanvasContent: (props) => <CanvasContent {...props} />,

    getActionButtons: ({ attachment, updateOrigin, openCanvas }) => {
      const sloId = saver.getTargetSloId(attachment);
      const disabledReason = getDisabledReason();
      const saveButton: ActionButton = {
        label:
          sloId === undefined
            ? i18n.translate('xpack.slo.agentBuilder.sloDefinition.createButton', {
                defaultMessage: 'Create SLO',
              })
            : i18n.translate('xpack.slo.agentBuilder.sloDefinition.updateButton', {
                defaultMessage: 'Update SLO',
              }),
        icon: 'save',
        type: ActionButtonType.PRIMARY,
        disabled: disabledReason !== undefined,
        disabledReason,
        handler: () => saver.save({ attachment, updateOrigin }),
      };

      // The canvas is the only place showing the full definition; `openCanvas` is undefined inside it.
      const viewDefinitionButtons: ActionButton[] =
        openCanvas === undefined
          ? []
          : [
              {
                label: i18n.translate('xpack.slo.agentBuilder.sloDefinition.viewDefinitionButton', {
                  defaultMessage: 'View definition',
                }),
                icon: 'eye',
                type: ActionButtonType.SECONDARY,
                handler: openCanvas,
              },
            ];
      const viewSloButtons: ActionButton[] =
        sloId === undefined
          ? []
          : [
              {
                label: i18n.translate('xpack.slo.agentBuilder.sloDefinition.viewButton', {
                  defaultMessage: 'View SLO',
                }),
                icon: 'popout',
                type: ActionButtonType.SECONDARY,
                href: http.basePath.prepend(paths.sloDetails(sloId, ALL_VALUE)),
                openInNewTab: true,
                handler: () => {},
              },
            ];

      return [saveButton, ...viewDefinitionButtons, ...viewSloButtons];
    },
  };
};
