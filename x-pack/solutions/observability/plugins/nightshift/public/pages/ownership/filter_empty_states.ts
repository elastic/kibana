/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useHistory } from 'react-router-dom';
import { createPath } from '../../common/ownership_urls';
import type { FilterEmptyState } from './filter_dropdown';

/**
 * What the Team, Service, Source and Learned in dropdowns say when they have nothing to list. The
 * links move around inside Nightshift; with no router (a test) the text shows without a link.
 */
export const useFilterEmptyStates = (): Record<
  'team' | 'service' | 'source' | 'connector' | 'learnedIn',
  FilterEmptyState
> => {
  const history = useHistory() as ReturnType<typeof useHistory> | undefined;
  const go = (path: string) => (history ? () => history.push(path) : undefined);
  const action = (label: string, path: string): FilterEmptyState['action'] => {
    const onClick = go(path);
    return onClick ? { label, onClick } : undefined;
  };
  return {
    team: {
      title: i18n.translate('xpack.nightshift.filterEmpty.teamTitle', {
        defaultMessage: 'No teams yet',
      }),
      description: i18n.translate('xpack.nightshift.filterEmpty.teamDescription', {
        defaultMessage: 'Teams show up when a source is connected, or you can add one.',
      }),
      action: action(
        i18n.translate('xpack.nightshift.filterEmpty.teamAction', {
          defaultMessage: 'Create team',
        }),
        createPath('team')
      ),
    },
    service: {
      title: i18n.translate('xpack.nightshift.filterEmpty.serviceTitle', {
        defaultMessage: 'No services yet',
      }),
      description: i18n.translate('xpack.nightshift.filterEmpty.serviceDescription', {
        defaultMessage: 'Services show up when a source is connected or telemetry arrives.',
      }),
      action: action(
        i18n.translate('xpack.nightshift.filterEmpty.serviceAction', {
          defaultMessage: 'Create service',
        }),
        createPath('service')
      ),
    },
    source: {
      title: i18n.translate('xpack.nightshift.filterEmpty.sourceTitle', {
        defaultMessage: 'No sources yet',
      }),
      description: i18n.translate('xpack.nightshift.filterEmpty.sourceDescription', {
        defaultMessage: 'Connect PagerDuty, Rootly or GitHub to start learning.',
      }),
      action: action(
        i18n.translate('xpack.nightshift.filterEmpty.sourceAction', {
          defaultMessage: 'Connect a source',
        }),
        '/sources'
      ),
    },
    connector: {
      title: i18n.translate('xpack.nightshift.filterEmpty.connectorTitle', {
        defaultMessage: 'No connectors yet',
      }),
      description: i18n.translate('xpack.nightshift.filterEmpty.connectorDescription', {
        defaultMessage: 'Connect PagerDuty, Rootly or GitHub to start learning.',
      }),
      action: action(
        i18n.translate('xpack.nightshift.filterEmpty.connectorAction', {
          defaultMessage: 'Connect a source',
        }),
        '/sources'
      ),
    },
    learnedIn: {
      title: i18n.translate('xpack.nightshift.filterEmpty.learnedInTitle', {
        defaultMessage: 'Nothing learned yet',
      }),
      description: i18n.translate('xpack.nightshift.filterEmpty.learnedInDescription', {
        defaultMessage: 'Runs of scans and investigations that add knowledge appear here.',
      }),
    },
  };
};

/**
 * "Create team" / "Create service" for a dropdown whose search found nothing: it opens the Add
 * form with the typed name filled in. Without a router (a test) there is none.
 */
export const useCreateAction = (kind: 'team' | 'service') => {
  const history = useHistory() as ReturnType<typeof useHistory> | undefined;
  if (!history) {
    return undefined;
  }
  return {
    label:
      kind === 'team'
        ? i18n.translate('xpack.nightshift.filterEmpty.createTeam', {
            defaultMessage: 'Create team',
          })
        : i18n.translate('xpack.nightshift.filterEmpty.createService', {
            defaultMessage: 'Create service',
          }),
    onCreate: (name: string) => history.push(createPath(kind, name)),
  };
};
