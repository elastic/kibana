/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  copyToClipboard,
  EuiButtonIcon,
  EuiContextMenu,
  EuiIcon,
  EuiPopover,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiContextMenuPanelDescriptor } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { CoreStart, useService } from '@kbn/core-di-browser';

const MORE_ACTIONS_LABEL = i18n.translate('xpack.alertingV2.externalSources.list.action.more', {
  defaultMessage: 'More actions',
});

interface ExternalSourceActionsMenuProps {
  sourceId: string;
  webhookUrl: string;
  /** Edit is offered only when this is set, so the caller decides who may edit. */
  onEdit?: () => void;
  /** Delete is offered only when this is set, so the caller decides who may delete. */
  onDelete?: () => void;
}

/**
 * The three-dot menu of an external source row: copy its webhook URL and, optionally, edit or
 * delete it.
 */
export const ExternalSourceActionsMenu = ({
  sourceId,
  webhookUrl,
  onEdit,
  onDelete,
}: ExternalSourceActionsMenuProps) => {
  const { euiTheme } = useEuiTheme();
  const { toasts } = useService(CoreStart('notifications'));
  const [isOpen, setIsOpen] = useState(false);
  const closePopover = useCallback(() => setIsOpen(false), []);

  const panels = useMemo((): EuiContextMenuPanelDescriptor[] => {
    const editItems = onEdit
      ? [
          {
            key: 'edit',
            name: i18n.translate('xpack.alertingV2.externalSources.list.action.edit', {
              defaultMessage: 'Edit',
            }),
            icon: 'pencil',
            onClick: () => {
              closePopover();
              onEdit();
            },
            'data-test-subj': `externalSourceEditAction-${sourceId}`,
          },
        ]
      : [];

    const copyItem = {
      key: 'copyWebhookUrl',
      name: i18n.translate('xpack.alertingV2.externalSources.list.action.copyWebhookUrl', {
        defaultMessage: 'Copy webhook URL',
      }),
      icon: 'copy',
      onClick: () => {
        closePopover();
        if (copyToClipboard(webhookUrl)) {
          toasts.addSuccess(
            i18n.translate('xpack.alertingV2.externalSources.list.action.webhookUrlCopied', {
              defaultMessage: 'Webhook URL copied',
            })
          );
          return;
        }
        toasts.addDanger(
          i18n.translate('xpack.alertingV2.externalSources.list.action.webhookUrlCopyFailed', {
            defaultMessage: 'Failed to copy the webhook URL',
          })
        );
      },
      'data-test-subj': `externalSourceCopyWebhookUrlAction-${sourceId}`,
    };

    const deleteItems = onDelete
      ? [
          { isSeparator: true as const, key: 'separator' },
          {
            key: 'delete',
            name: i18n.translate('xpack.alertingV2.externalSources.list.action.delete', {
              defaultMessage: 'Delete',
            }),
            icon: <EuiIcon type="trash" size="m" color="danger" aria-hidden={true} />,
            css: css`
              color: ${euiTheme.colors.textDanger};
            `,
            onClick: () => {
              closePopover();
              onDelete();
            },
            'data-test-subj': `externalSourceDeleteAction-${sourceId}`,
          },
        ]
      : [];

    return [{ id: 0, items: [...editItems, copyItem, ...deleteItems] }];
  }, [sourceId, webhookUrl, onEdit, onDelete, closePopover, toasts, euiTheme.colors.textDanger]);

  return (
    <EuiPopover
      button={
        <EuiToolTip content={MORE_ACTIONS_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="boxesVertical"
            color="text"
            aria-label={MORE_ACTIONS_LABEL}
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj={`externalSourceActionsButton-${sourceId}`}
          />
        </EuiToolTip>
      }
      isOpen={isOpen}
      closePopover={closePopover}
      panelPaddingSize="none"
      anchorPosition="downRight"
      aria-label={MORE_ACTIONS_LABEL}
    >
      <EuiContextMenu initialPanelId={0} panels={panels} />
    </EuiPopover>
  );
};
