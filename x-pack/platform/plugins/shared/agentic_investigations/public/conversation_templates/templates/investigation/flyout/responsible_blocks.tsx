/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { InvestigationTeamRole } from '../../../../../common';

/** Why an impacted team is there, for its tooltip. */
export const affectedWhy = (role: InvestigationTeamRole, alerted?: string): string => {
  if (role.reason === 'person' && !role.was_responsible_until) {
    return role.set_by_user
      ? i18n.translate('xpack.agenticInvestigations.routing.affected.addedBy', {
          defaultMessage: 'Added by {user}, for information',
          values: { user: role.set_by_user },
        })
      : i18n.translate('xpack.agenticInvestigations.routing.affected.added', {
          defaultMessage: 'Added by a person, for information',
        });
  }
  if (role.was_responsible_until) {
    return i18n.translate('xpack.agenticInvestigations.routing.affected.wasResponsible', {
      defaultMessage: 'Was responsible until {time}',
      values: { time: new Date(role.was_responsible_until).toLocaleString() },
    });
  }
  if (role.service && alerted) {
    return i18n.translate('xpack.agenticInvestigations.routing.affected.impactOf', {
      defaultMessage: "Owns {service}, impacted by {alerted} · from the investigation's findings",
      values: { service: role.service, alerted },
    });
  }
  return role.service
    ? i18n.translate('xpack.agenticInvestigations.routing.affected.impact', {
        defaultMessage: "Owns {service}, impacted · from the investigation's findings",
        values: { service: role.service },
      })
    : i18n.translate('xpack.agenticInvestigations.routing.affected.findings', {
        defaultMessage: "From the investigation's findings",
      });
};
