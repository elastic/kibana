/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentCatalogue } from '@kbn/streams-schema';
import type { Meta, StoryObj } from '@storybook/react';
import { useActorRef, useSelector } from '@xstate/react';
import React, { useMemo } from 'react';
import { createMachine } from 'xstate';
import { toComponentChecker } from '../../../services/component_catalogue';
import catalogueSnapshot from '../../../services/component_catalogue/catalogue_snapshot/components_v1.json';
import { usedComponentIds } from '../../../services/unit_pipeline';
import type { SimulateFixtureScenario } from '../../../services/unit_preview_client/fixture_simulate';
import { createFixtureUnitPreviewClient } from '../../../services/unit_preview_client/fixture_unit_preview_client';
import type { UnitPreviewClient } from '../../../services/unit_preview_client/types';
import {
  getProcessingNodeProcessors,
  type DraftProcessor,
} from '../../../services/unit_processing';
import { ProcessorList } from '../processor_list';
import { processingFlyoutMachine } from '../state_management/processing_flyout_machine';
import { SAMPLE_PREVIEW_PIPELINE_SLOT, SAMPLE_PREVIEW_UNIT } from './sample_preview_fixtures';
import { SamplePreviewPane } from './sample_preview_pane';
import type { UnitPreviewSession } from './state_management/unit_preview_session';
import { UnitPreviewClientProvider, WithUnitPreview } from './unit_preview_client_provider';
import { useFlyoutPreview } from './use_flyout_preview';

const CATALOGUE = catalogueSnapshot as ComponentCatalogue;
const UNIT = SAMPLE_PREVIEW_UNIT;
const SLOT = SAMPLE_PREVIEW_PIPELINE_SLOT;
const COMPONENT_IDS = usedComponentIds(UNIT);
const NO_SHARED_PROCESSORS: ReadonlySet<string> = new Set();
// The story has no configuration service: every processor passes its check.
const checkComponent = toComponentChecker(async () => ({ valid: true, diagnostics: [] }));
const canvasMachine = createMachine({});

function ListAndPane({
  client,
  session,
}: {
  client: UnitPreviewClient;
  session: UnitPreviewSession;
}) {
  const parentRef = useActorRef(canvasMachine);
  const ref = useActorRef(processingFlyoutMachine, {
    input: {
      slot: SLOT,
      telemetry: ['logs', 'docs', 'traces'],
      processors: getProcessingNodeProcessors(UNIT, SLOT),
      editable: true,
      parentRef,
    },
  });
  const steps = useSelector(ref, (state) => state.context.steps);
  const editingKey = useSelector(ref, (state) => state.context.editingKey);
  const isEditing = useSelector(ref, (state) => state.matches('editing'));
  const createPosition = useSelector(ref, (state) => state.context.createPosition);
  const selectedKey = useSelector(ref, (state) => state.context.selectedKey);
  const handlers = useMemo(
    () => ({
      onCreate: () => ref.send({ type: 'step.create' }),
      onEdit: (key: string) => ref.send({ type: 'step.edit', key }),
      onDelete: (key: string) => ref.send({ type: 'step.delete', key }),
      onDuplicate: (key: string) => ref.send({ type: 'step.duplicate', key }),
      onMove: (from: number, to: number) => ref.send({ type: 'step.reorder', from, to }),
      onCommit: (processor: DraftProcessor) => ref.send({ type: 'step.commit', processor }),
      onCancel: () => ref.send({ type: 'step.cancel' }),
      onChange: () => ref.send({ type: 'step.change' }),
      onDraftChange: (draft: DraftProcessor | undefined) => ref.send({ type: 'step.draft', draft }),
      onSelect: (key: string) => ref.send({ type: 'step.select', key }),
    }),
    [ref]
  );
  const preview = useFlyoutPreview({
    flyoutRef: ref,
    client,
    session,
    unit: UNIT,
    slot: SLOT,
    readOnly: false,
    reservedIds: COMPONENT_IDS,
  });

  return (
    <div style={{ display: 'flex', blockSize: 640 }}>
      <div style={{ inlineSize: 460, overflowY: 'auto', padding: 16 }}>
        <ProcessorList
          catalogue={CATALOGUE}
          steps={steps}
          editingKey={editingKey}
          isEditing={isEditing}
          newStepPosition={createPosition}
          editable
          telemetry={['logs', 'docs', 'traces']}
          diagnostics={[]}
          results={preview.simulate.result?.stepsByKey}
          selectedKey={selectedKey}
          sharedProcessorIds={NO_SHARED_PROCESSORS}
          componentRefs={[]}
          checkComponent={checkComponent}
          componentIds={COMPONENT_IDS}
          {...handlers}
        />
      </div>
      <div style={{ inlineSize: 700 }}>
        <SamplePreviewPane preview={preview} />
      </div>
    </div>
  );
}

interface ProcessingPreviewStoryProps {
  /** What `simulate` answers. Every record changed when not given. */
  simulate?: SimulateFixtureScenario;
}

/**
 * The list of processors and the preview pane next to each other, as in the processing flyout,
 * on the state machines of the flyout and a fixture client. Adding, editing, deleting,
 * duplicating and moving a processor simulate as they do there: a change in the editor after a
 * pause in typing, a change of the list at once.
 */
function ProcessingPreviewStory({ simulate }: ProcessingPreviewStoryProps) {
  const client = useMemo(
    () => createFixtureUnitPreviewClient({ scenario: 'records', simulate }),
    [simulate]
  );
  return (
    <UnitPreviewClientProvider client={client}>
      <WithUnitPreview>{(preview) => <ListAndPane {...preview} />}</WithUnitPreview>
    </UnitPreviewClientProvider>
  );
}

const meta: Meta<typeof ProcessingPreviewStory> = {
  title: 'streams/processing/ProcessingPreview',
  component: ProcessingPreviewStory,
};

export default meta;

type Story = StoryObj<typeof ProcessingPreviewStory>;

/**
 * Edit the processor or add one: the preview follows what is in the editor. With more than one
 * processor, the eye on a card shows the records as they leave that processor.
 */
export const WhileTyping: Story = {
  args: { simulate: 'changed' },
};

/** The first processor fails on some records: the card shows the error, the table the status. */
export const StepFailed: Story = {
  args: { simulate: 'stepFailed' },
};

/** The first processor drops some records, which the processors after it never see. */
export const Dropped: Story = {
  args: { simulate: 'dropped' },
};

/** The first processor makes some records too large to preview: the cards count them. */
export const OutputTooLarge: Story = {
  args: { simulate: 'outputTooLarge' },
};

/** The draft does not compile: in the editor it is a note, for the list it is the diagnostics. */
export const RejectedDraft: Story = {
  args: { simulate: 'rejectedDraft' },
};
