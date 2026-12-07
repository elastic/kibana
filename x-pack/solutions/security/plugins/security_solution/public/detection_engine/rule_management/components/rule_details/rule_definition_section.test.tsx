/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type {
  api_detection_engine_model_rule_schema_AlertSuppressionMissingFieldsStrategy as AlertSuppressionMissingFieldsStrategy,
  api_detection_engine_model_rule_schema_RuleResponse as RuleResponse,
} from '@kbn/security-solution-detection-common';
import {
  RequiredFields,
  RuleDefinitionSection,
  constructThreatMappingDescription,
} from './rule_definition_section';

import * as useAlertSuppressionMock from '../../logic/use_alert_suppression';
import * as useGetSavedQueryMock from '../../../common/use_get_saved_query';
import * as useUpsellingMessageMock from '../../../../common/hooks/use_upselling';
import {
  ALERT_SUPPRESSION_DO_NOT_SUPPRESS_ON_MISSING_FIELDS,
  ALERT_SUPPRESSION_PER_RULE_EXECUTION,
  ALERT_SUPPRESSION_SUPPRESS_ON_MISSING_FIELDS,
} from '../../../rule_creation_ui/components/description_step/translations';

jest.spyOn(useGetSavedQueryMock, 'useGetSavedQuery').mockReturnValue({
  isSavedQueryLoading: false,
  savedQueryBar: {
    saved_id: 'id',
    filters: [],
    query: {
      query: 'query',
      language: 'kquery',
    },
    title: 'title',
  },
  savedQuery: undefined,
});
jest
  .spyOn(useUpsellingMessageMock, 'useUpsellingMessage')
  .mockReturnValue(
    'Alert suppression is configured but will not be applied due to insufficient licensing'
  );

describe('RuleDefinitionSection', () => {
  describe('Alert Suppression', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    test('should display all suppression fields when the rule contains alert_suppression with all properties similar to a query rule', () => {
      jest
        .spyOn(useAlertSuppressionMock, 'useAlertSuppression')
        .mockReturnValueOnce({ isSuppressionEnabled: true });
      const rule: Partial<RuleResponse> = {
        alert_suppression: {
          group_by: ['field1', 'field2'],
          duration: { value: 2, unit: 'h' },
          missing_fields_strategy: 'suppress' as AlertSuppressionMissingFieldsStrategy,
        },
      };

      render(<RuleDefinitionSection rule={rule} />);

      expect(screen.getByTestId('alertSuppressionGroupByPropertyTitle')).toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionDurationPropertyTitle')).toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionMissingFieldPropertyTitle')).toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionGroupByPropertyValue')).toHaveTextContent(
        'field1field2'
      );
      expect(screen.getByTestId('alertSuppressionDurationPropertyValue')).toHaveTextContent('2h');
      expect(screen.getByTestId('alertSuppressionMissingFieldsPropertyValue')).toHaveTextContent(
        ALERT_SUPPRESSION_SUPPRESS_ON_MISSING_FIELDS
      );
    });
    test('should display the suppression duration correctly when it runs per rule execution', () => {
      jest
        .spyOn(useAlertSuppressionMock, 'useAlertSuppression')
        .mockReturnValueOnce({ isSuppressionEnabled: true });
      const rule: Partial<RuleResponse> = {
        alert_suppression: {
          group_by: ['field1', 'field2'],
          missing_fields_strategy: 'suppress' as AlertSuppressionMissingFieldsStrategy,
        },
      };

      render(<RuleDefinitionSection rule={rule} />);

      expect(screen.getByTestId('alertSuppressionGroupByPropertyTitle')).toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionDurationPropertyTitle')).toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionMissingFieldPropertyTitle')).toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionGroupByPropertyValue')).toHaveTextContent(
        'field1field2'
      );
      expect(screen.getByTestId('alertSuppressionDurationPropertyValue')).toHaveTextContent(
        ALERT_SUPPRESSION_PER_RULE_EXECUTION
      );
      expect(screen.getByTestId('alertSuppressionMissingFieldsPropertyValue')).toHaveTextContent(
        ALERT_SUPPRESSION_SUPPRESS_ON_MISSING_FIELDS
      );
    });

    test('should render only AlertSuppressionTitle and SuppressAlertsDuration when rule type does not have group_by field like threshold', () => {
      jest
        .spyOn(useAlertSuppressionMock, 'useAlertSuppression')
        .mockReturnValueOnce({ isSuppressionEnabled: true });
      const rule: Partial<RuleResponse> = {
        alert_suppression: {
          duration: { value: 2, unit: 'm' },
          missing_fields_strategy: 'doNotSuppress' as AlertSuppressionMissingFieldsStrategy,
        },
      };

      render(<RuleDefinitionSection rule={rule} />);

      expect(screen.queryByTestId('alertSuppressionGroupByPropertyTitle')).not.toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionMissingFieldPropertyTitle')).toBeInTheDocument();
      expect(screen.getByTestId('alertSuppressionDurationPropertyValue')).toHaveTextContent('2m');
      expect(screen.getByTestId('alertSuppressionMissingFieldsPropertyValue')).toHaveTextContent(
        ALERT_SUPPRESSION_DO_NOT_SUPPRESS_ON_MISSING_FIELDS
      );
    });

    test('does not render suppression fields when isSuppressionEnabled is false', () => {
      const rule: Partial<RuleResponse> = {
        alert_suppression: {
          group_by: ['field1', 'field2'],
          duration: { value: 2, unit: 'h' },
          missing_fields_strategy: 'doNotSuppress' as AlertSuppressionMissingFieldsStrategy,
        },
      };

      jest
        .spyOn(useAlertSuppressionMock, 'useAlertSuppression')
        .mockReturnValueOnce({ isSuppressionEnabled: false });

      render(<RuleDefinitionSection rule={rule} />);

      expect(screen.queryByTestId('alertSuppressionGroupByPropertyTitle')).not.toBeInTheDocument();
      expect(screen.queryByTestId('alertSuppressionDurationPropertyTitle')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('alertSuppressionMissingFieldPropertyTitle')
      ).not.toBeInTheDocument();
    });

    test('does not render suppression fields when alert_suppression property is not present in the rule', () => {
      const rule: Partial<RuleResponse> = {};

      jest
        .spyOn(useAlertSuppressionMock, 'useAlertSuppression')
        .mockReturnValueOnce({ isSuppressionEnabled: true });

      render(<RuleDefinitionSection rule={rule} />);

      expect(screen.queryByTestId('alertSuppressionGroupByPropertyTitle')).not.toBeInTheDocument();
      expect(screen.queryByTestId('alertSuppressionDurationPropertyTitle')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('alertSuppressionMissingFieldPropertyTitle')
      ).not.toBeInTheDocument();
    });
  });

  describe('RequiredFields', () => {
    const createRequiredFields = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ name: `field${i}`, type: 'keyword', ecs: false }));

    it('shows duplicated required fields once', () => {
      const requiredFields = [...createRequiredFields(2), ...createRequiredFields(2)];

      render(<RequiredFields requiredFields={requiredFields} />);

      expect(screen.getAllByTestId('requiredFieldsPropertyValueItem')).toHaveLength(2);
    });

    it('shows all required fields for short lists', () => {
      render(<RequiredFields requiredFields={createRequiredFields(15)} />);

      expect(screen.getAllByTestId('requiredFieldsPropertyValueItem')).toHaveLength(15);
      expect(
        screen.queryByTestId('toggleRequiredFieldsPropertyValueFoldButton')
      ).not.toBeInTheDocument();
    });

    it('shows only the first 15 required fields for long lists', () => {
      render(<RequiredFields requiredFields={createRequiredFields(20)} />);

      expect(screen.getAllByTestId('requiredFieldsPropertyValueItem')).toHaveLength(15);
      expect(screen.getAllByTestId('requiredFieldsPropertyValueItem')[14].textContent).toBe(
        ' field14'
      );
      expect(screen.getByTestId('toggleRequiredFieldsPropertyValueFoldButton')).toHaveTextContent(
        'Show 5 more'
      );
    });

    it('shows and hides the folded required fields', () => {
      render(<RequiredFields requiredFields={createRequiredFields(20)} />);

      fireEvent.click(screen.getByTestId('toggleRequiredFieldsPropertyValueFoldButton'));

      expect(screen.getAllByTestId('requiredFieldsPropertyValueItem')).toHaveLength(20);
      expect(screen.getByTestId('toggleRequiredFieldsPropertyValueFoldButton')).toHaveTextContent(
        'Show less'
      );

      fireEvent.click(screen.getByTestId('toggleRequiredFieldsPropertyValueFoldButton'));

      expect(screen.getAllByTestId('requiredFieldsPropertyValueItem')).toHaveLength(15);
    });
  });

  describe('constructThreatMappingDescription', () => {
    it('returns correct description for single entry, negate undefined', () => {
      const result = constructThreatMappingDescription([
        {
          entries: [
            {
              field: 'host.name',
              value: 'threat.indicator.host.name',
              type: 'mapping' as const,
            },
          ],
        },
      ]);
      expect(result).toBe('host.name MATCHES threat.indicator.host.name');
    });

    it('returns correct description for single entry, negate=false', () => {
      const result = constructThreatMappingDescription([
        {
          entries: [
            {
              field: 'host.name',
              value: 'threat.indicator.host.name',
              negate: false,
              type: 'mapping' as const,
            },
          ],
        },
      ]);
      expect(result).toBe('host.name MATCHES threat.indicator.host.name');
    });

    it('returns correct description for single entry, negate=true', () => {
      const result = constructThreatMappingDescription([
        {
          entries: [
            {
              field: 'host.name',
              value: 'threat.indicator.host.name',
              negate: true,
              type: 'mapping' as const,
            },
          ],
        },
      ]);
      expect(result).toBe('host.name DOES NOT MATCH threat.indicator.host.name');
    });

    it('returns correct description for multiple AND and OR entries', () => {
      const result = constructThreatMappingDescription([
        {
          entries: [
            {
              field: 'host.name',
              value: 'threat.indicator.host.name',
              negate: true,
              type: 'mapping' as const,
            },
            {
              field: 'user.name',
              value: 'threat.indicator.user.name',
              negate: false,
              type: 'mapping' as const,
            },
          ],
        },
        {
          entries: [
            {
              field: 'process.name',
              value: 'threat.indicator.process.name',
              negate: false,
              type: 'mapping' as const,
            },
          ],
        },
      ]);
      expect(result).toBe(
        '((host.name DOES NOT MATCH threat.indicator.host.name) AND (user.name MATCHES threat.indicator.user.name)) OR (process.name MATCHES threat.indicator.process.name)'
      );
    });
  });
});
