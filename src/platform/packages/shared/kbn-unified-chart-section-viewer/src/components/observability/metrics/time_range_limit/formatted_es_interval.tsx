/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { Unit } from '@kbn/datemath';
import { splitStringInterval } from '@kbn/data-plugin/common';
import { FormattedMessage } from '@kbn/i18n-react';

/** Localized phrase for an Elasticsearch interval such as "7d". An unrecognized value is shown as given. */
export const FormattedEsInterval = ({ interval }: { interval: string }) => {
  const parsed = splitStringInterval(interval);
  if (!parsed) {
    return <>{interval}</>;
  }
  return <FormattedIntervalUnit value={parsed.value} unit={parsed.unit} />;
};

const FormattedIntervalUnit = ({ value, unit }: { value: number; unit: Unit }) => {
  switch (unit) {
    case 'ms':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.millisecondsLabel"
          defaultMessage="{value, plural, one {# millisecond} other {# milliseconds}}"
          values={{ value }}
        />
      );
    case 's':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.secondsLabel"
          defaultMessage="{value, plural, one {# second} other {# seconds}}"
          values={{ value }}
        />
      );
    case 'm':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.minutesLabel"
          defaultMessage="{value, plural, one {# minute} other {# minutes}}"
          values={{ value }}
        />
      );
    case 'h':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.hoursLabel"
          defaultMessage="{value, plural, one {# hour} other {# hours}}"
          values={{ value }}
        />
      );
    case 'd':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.daysLabel"
          defaultMessage="{value, plural, one {# day} other {# days}}"
          values={{ value }}
        />
      );
    case 'w':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.weeksLabel"
          defaultMessage="{value, plural, one {# week} other {# weeks}}"
          values={{ value }}
        />
      );
    case 'M':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.monthsLabel"
          defaultMessage="{value, plural, one {# month} other {# months}}"
          values={{ value }}
        />
      );
    case 'y':
      return (
        <FormattedMessage
          id="metricsExperience.grid.timeRangeLimitInterval.yearsLabel"
          defaultMessage="{value, plural, one {# year} other {# years}}"
          values={{ value }}
        />
      );
  }
};
