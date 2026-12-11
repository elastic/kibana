/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { PanelText } from '../../../../common/components/panel_text';
import type { RuleMigrationStats } from '../../types';
import { MigrationSourceDropdown } from '../migration_source_step/migration_source_dropdown';
import type { MigrationSourceDropdownProps } from '../migration_source_step/use_migration_source_step';
import type {
  MigrationSource,
  MigrationStepProps,
  MissingResourcesIndexed,
  OnMissingResourcesFetched,
  Step,
} from '../../../common/types';
import { STEP_COMPONENTS } from './configs';
import { useRuleMigrationVendorCopy } from '../../hooks/use_rule_migration_vendor_copy';

export interface RuleMigrationDataInputBodyProps {
  migrationSource: MigrationSource;
  setMigrationSource: MigrationSourceDropdownProps['setMigrationSource'];
  migrationSourceDisabled: boolean;
  migrationSourceOptions: MigrationSourceDropdownProps['migrationSourceOptions'];
  dataInputStep: number;
  setDataInputStep: React.Dispatch<React.SetStateAction<number>>;
  migrationStats?: RuleMigrationStats;
  missingResourcesIndexed?: MissingResourcesIndexed;
  onMigrationCreated: (createdMigrationStats: RuleMigrationStats) => void;
  onMissingResourcesFetched: OnMissingResourcesFetched;
}

/** Source picker, vendor steps and copyright notice of the rule migration data input wizard. */
export const RuleMigrationDataInputBody = React.memo<RuleMigrationDataInputBodyProps>(
  ({
    migrationSource,
    setMigrationSource,
    migrationSourceDisabled,
    migrationSourceOptions,
    dataInputStep,
    setDataInputStep,
    migrationStats,
    missingResourcesIndexed,
    onMigrationCreated,
    onMissingResourcesFetched,
  }) => {
    const { copyrightNotice } = useRuleMigrationVendorCopy(migrationSource);
    return (
      <EuiFlexGroup direction="column" gutterSize="m">
        <EuiFlexItem>
          <MigrationSourceDropdown
            migrationSource={migrationSource}
            setMigrationSource={setMigrationSource}
            disabled={migrationSourceDisabled}
            migrationSourceOptions={migrationSourceOptions}
          />
        </EuiFlexItem>
        {STEP_COMPONENTS[migrationSource].map((step: Step<MigrationStepProps>) => (
          <EuiFlexItem key={step.id}>
            <step.Component
              dataInputStep={dataInputStep}
              migrationSource={migrationSource}
              migrationStats={migrationStats}
              missingResourcesIndexed={missingResourcesIndexed}
              onMigrationCreated={onMigrationCreated}
              onMissingResourcesFetched={onMissingResourcesFetched}
              setDataInputStep={setDataInputStep}
            />
          </EuiFlexItem>
        ))}
        <EuiFlexItem>
          <PanelText size="xs" subdued cursive>
            <p>{copyrightNotice}</p>
          </PanelText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
);
RuleMigrationDataInputBody.displayName = 'RuleMigrationDataInputBody';
