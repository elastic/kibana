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
  type InlineRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import { sloFeatureId } from '@kbn/observability-plugin/common';
import { ALL_VALUE } from '@kbn/slo-constants';
import { paths } from '@kbn/slo-shared-plugin/common/locators/paths';
import React, { useEffect, useSyncExternalStore, type ComponentType } from 'react';
import type { SloDefinitionAttachment } from '../../common/agent_builder/slo_definition_attachment';
import type { SLORepositoryClient } from '../types';
import { createUnwrappingSloClient } from '../utils/unwrap_slo_client';
import { createSloDefinitionSaver, type SloDefinitionSaver } from './save_slo_definition';

type ContentComponent = ComponentType<AttachmentRenderProps<SloDefinitionAttachment>>;

interface SloDefinitionAttachmentDefinitionServices {
  core: CoreStart;
  licensing: LicensingPluginStart;
  sloClient: SLORepositoryClient;
  InlineContent: ContentComponent;
  CanvasContent: ContentComponent;
}

interface AttachmentContentProps extends AttachmentRenderProps<SloDefinitionAttachment> {
  Content: ContentComponent;
  saver: SloDefinitionSaver;
  registerActionButtons?: InlineRenderCallbacks['registerActionButtons'];
}

function AttachmentContent({
  Content,
  saver,
  registerActionButtons,
  ...props
}: AttachmentContentProps) {
  const { attachment } = props;
  const isSaved = useSyncExternalStore(saver.subscribe, () => saver.isSaved(attachment));

  // Agent Builder does not redraw the header when only the sync date of the attachment changes.
  // Registering buttons redraws it, so the badge goes away after a save.
  useEffect(() => {
    if (isSaved) {
      registerActionButtons?.([]);
    }
  }, [isSaved, registerActionButtons]);

  return <Content {...props} />;
}

const NOT_SAVED_BADGE: HeaderBadge = {
  label: i18n.translate('xpack.slo.agentBuilder.sloDefinition.notSavedBadge', {
    defaultMessage: 'Not saved',
  }),
  color: 'primary',
  iconType: 'save',
};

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
      badges: saver.isSaved(attachment) ? undefined : [NOT_SAVED_BADGE],
    }),

    renderInlineContent: (props, callbacks) => (
      <AttachmentContent
        {...props}
        Content={InlineContent}
        saver={saver}
        registerActionButtons={callbacks?.registerActionButtons}
      />
    ),
    renderCanvasContent: (props, { registerActionButtons }) => (
      <AttachmentContent
        {...props}
        Content={CanvasContent}
        saver={saver}
        registerActionButtons={registerActionButtons}
      />
    ),

    getActionButtons: ({ attachment, updateOrigin, openCanvas }) => {
      const sloId = saver.getTargetSloId(attachment);
      const disabledReason = getDisabledReason();
      const buttons: ActionButton[] = [
        {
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
        },
      ];

      if (openCanvas) {
        buttons.push({
          label: i18n.translate('xpack.slo.agentBuilder.sloDefinition.viewDefinitionButton', {
            defaultMessage: 'View definition',
          }),
          icon: 'eye',
          type: ActionButtonType.SECONDARY,
          handler: openCanvas,
        });
      }

      if (sloId !== undefined) {
        buttons.push({
          label: i18n.translate('xpack.slo.agentBuilder.sloDefinition.viewButton', {
            defaultMessage: 'View SLO',
          }),
          icon: 'popout',
          type: ActionButtonType.SECONDARY,
          href: http.basePath.prepend(paths.sloDetails(sloId, ALL_VALUE)),
          openInNewTab: true,
          handler: () => {},
        });
      }

      return buttons;
    },
  };
};
