/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { ProcessingNodeRef } from '../../../services/unit_graph';
import { usedComponentIds } from '../../../services/unit_pipeline';
import type { KeyedProcessor } from '../../../services/unit_preview/simulate_target';
import { getProcessingNodeProcessors, toDraftProcessor } from '../../../services/unit_processing';
import type { Unit } from '../../../services/unit_repository';
import { SamplePreviewPane } from './sample_preview_pane';
import type { SimulateMode } from './state_management/unit_simulate_machine';
import { WithUnitPreview } from './unit_preview_client_provider';
import { useUnitPreview, type UnitPreviewState } from './use_unit_preview';

interface SamplePreviewHarnessProps {
  unit: Unit;
  slot: ProcessingNodeRef;
  readOnly: boolean;
  /** The processors to simulate. The processors of the node in the unit when not given. */
  processors?: readonly KeyedProcessor[];
  mode?: SimulateMode;
  outputAtKey?: string;
  onNotConfigured?: () => void;
  /** What to show of the preview. The preview pane when not given. */
  children?: (preview: UnitPreviewState) => React.ReactNode;
}

/**
 * The preview of a processing node without the flyout around it, for the stories and the tests
 * of what shows it. In the flyout the preview belongs to the flyout, which shares it between the
 * list of processors and the pane; here it simulates the processors the node has in the unit,
 * with the client of the `UnitPreviewClientProvider` above it.
 */
export function SamplePreviewHarness(props: SamplePreviewHarnessProps) {
  return (
    <WithUnitPreview>
      {({ client, session }) => <HarnessedPreview {...props} client={client} session={session} />}
    </WithUnitPreview>
  );
}

function HarnessedPreview({
  unit,
  slot,
  processors,
  children,
  ...rest
}: SamplePreviewHarnessProps & Pick<Parameters<typeof useUnitPreview>[0], 'client' | 'session'>) {
  const nodeProcessors = useMemo(
    () =>
      getProcessingNodeProcessors(unit, slot).map((processor, index): KeyedProcessor => ({
        key: `step-${index}`,
        processor: toDraftProcessor(processor),
      })),
    [unit, slot]
  );
  const reservedIds = useMemo(() => usedComponentIds(unit), [unit]);
  const preview = useUnitPreview({
    ...rest,
    unit,
    slot,
    reservedIds,
    processors: processors ?? nodeProcessors,
  });
  return <>{children ? children(preview) : <SamplePreviewPane preview={preview} />}</>;
}
