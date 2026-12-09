/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLink } from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { FormattedMessage } from '@kbn/i18n-react';
import { toMountPoint } from '@kbn/react-kibana-mount';
import React, { useCallback } from 'react';
import { servicePath, teamPath } from '../../common/ownership_urls';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { useOpenObjectInPlace } from './use_open_object_in_place';

export type OwnershipRecordKind = 'team' | 'service';

/** "Confirmed {name}", and where to add more details: the Teams or Services page, as a link. */
export const showConfirmedToast = ({
  kind,
  id,
  name,
  application,
  notifications,
  services,
  open,
}: {
  kind: OwnershipRecordKind;
  id: string;
  name: string;
  application: CoreStart['application'];
  notifications: CoreStart['notifications'];
  /** What `toMountPoint` renders with. */
  services: Parameters<typeof toMountPoint>[1];
  /** Opens the record's flyout in place; the link's href stays for a new tab. */
  open?: (ref: { kind: OwnershipRecordKind; id: string }) => void;
}) => {
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: kind === 'team' ? teamPath(id) : servicePath(id),
  });
  const page = (
    <EuiLink
      href={href}
      onClick={(event: React.MouseEvent) => {
        // A plain click opens the flyout where the person is; a modified one is a new tab.
        if (
          !open ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button > 0
        ) {
          return;
        }
        event.preventDefault();
        open({ kind, id });
      }}
      data-test-subj="nightshiftConfirmedToastLink"
    >
      {kind === 'team' ? TEAMS : SERVICES}
    </EuiLink>
  );
  notifications.toasts.addSuccess({
    title: i18n.translate('xpack.nightshift.confirmRecord.title', {
      defaultMessage: 'Confirmed {name}',
      values: { name },
    }),
    text: toMountPoint(
      <p>
        <FormattedMessage
          id="xpack.nightshift.confirmRecord.text"
          defaultMessage="Add more details in {page}."
          values={{ page }}
        />
      </p>,
      services
    ),
  });
};

/**
 * Confirms a suggested team or service from a picker, with the same accept call the Teams and
 * Services pages make (which refreshes every ownership list), then a short toast that links to
 * the record's page. A failed write already toasts its own error.
 */
export const useConfirmOwnershipRecord = () => {
  const services = useKibana().services;
  const { application, notifications } = services;
  const { acceptTeam, acceptService } = useOwnershipApiActions();
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const open = useOpenObjectInPlace();

  const confirm = useCallback(
    async (kind: OwnershipRecordKind, id: string, name: string = id) => {
      try {
        await (kind === 'team' ? acceptTeam : acceptService).mutateAsync({ id });
      } catch {
        return;
      }
      showConfirmedToast({ kind, id, name, application, notifications, services, open });
    },
    [acceptTeam, acceptService, application, notifications, services, open]
  );

  return { confirm, canManage };
};

const TEAMS = i18n.translate('xpack.nightshift.confirmRecord.teams', { defaultMessage: 'Teams' });
const SERVICES = i18n.translate('xpack.nightshift.confirmRecord.services', {
  defaultMessage: 'Services',
});
