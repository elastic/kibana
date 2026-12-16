/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeRegExp } from 'lodash';
import type { Locator, ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { StepFormDriver } from './step_form_driver';
import type { ScheduleFormShape, YamlValue } from '../workflow_yaml_types';
import { WEEKDAYS } from '../workflow_yaml_types';

/**
 * Matches a graph "+" wire-insertion control by its `data-insert-context`
 * (set verbatim from `WorkflowGraphInsertionContext` — see
 * `workflow_graph_wire_split_control.tsx`). Mirrors the shape the canvas
 * itself produces, so a spec can address a control the same way the app
 * addresses an insertion (`{ mode: 'after', stepName }`, etc.) without
 * depending on screen position or visible label text.
 */
export interface WireInsertSpec {
  readonly mode: 'prepend-step' | 'trigger' | 'after' | 'branch' | 'fallback';
  readonly stepName?: string;
  /** Only for `mode: 'branch'` — the owning step's branch slot kind. */
  readonly branchKind?: 'steps' | 'else' | 'branch' | 'case' | 'default';
  /** Only for `mode: 'branch'` with `branchKind` `case` or `branch` — which of the step's cases or branches. */
  readonly branchIndex?: number;
}

/** The id the graph gives the node of a step: its name, lower-cased, with `_` and spaces as `-`. */
export const graphNodeId = (stepName: string): string =>
  stepName.toLowerCase().replace(/[_\s]+/g, '-');

/** A trigger input as the manual trigger form takes it. */
export interface TriggerInputSpec {
  name: string;
  type: string;
  description?: string;
  options?: string[];
  enum?: string[];
  required?: boolean;
  default?: YamlValue;
}

/** A workflow constant as the settings flyout takes it. */
export interface ConstSpec {
  name: string;
  value: YamlValue;
}

export interface ErrorHandlingSpec {
  continue?: boolean;
  retry?: { 'max-attempts'?: number; delay?: string };
}

const FLOW_CONTROL_TYPES = new Set(['if', 'foreach', 'while', 'switch', 'parallel']);
const ACTION_MENU_TIMEOUT = 6_000;
const WIRE_CONTROL_TIMEOUT = 5_000;
const TOGGLE_TIMEOUT = 2_000;
const DISCARD_MODAL_TIMEOUT = 1_000;
const TRIGGER_MENU_TIMEOUT = 2_500;
const ADD_TRIGGER_ATTEMPTS = 4;

/**
 * Page object for authoring a workflow directly on the graph canvas: adding
 * a trigger from the empty state, inserting steps from a wire's "+" control
 * or a foreach group's first-step button, picking an action from the
 * resulting Actions menu, and editing the step configuration flyout that
 * opens on insert (Inputs form, optional fields, rename, close).
 */
export class WorkflowGraphAuthoringPage {
  public readonly emptyAddTrigger: Locator;
  public readonly actionsMenuSearch: Locator;
  public readonly triggerPanel: Locator;
  public readonly triggerPanelClose: Locator;
  public readonly stepConfigPanel: Locator;
  public readonly stepConfigPanelClose: Locator;
  public readonly stepConfigPanelEditName: Locator;
  public readonly stepConfigPanelNameInput: Locator;
  public readonly stepConfigPanelDiscardModal: Locator;
  public readonly addOptionalFieldButton: Locator;
  /** Writes the controls of the step form; the rebuild fixtures drive it directly. */
  public readonly form: StepFormDriver;
  public readonly fitViewButton: Locator;

  constructor(private readonly page: ScoutPage) {
    this.form = new StepFormDriver(page);
    this.emptyAddTrigger = this.page.testSubj.locator('workflowGraphEmptyAddTrigger');
    this.actionsMenuSearch = this.page.locator('#actions-menu-search');
    this.triggerPanel = this.page.testSubj.locator('workflowTriggerConfigPanel');
    this.triggerPanelClose = this.page.testSubj.locator('workflowTriggerConfigPanelClose');
    this.stepConfigPanel = this.page.testSubj.locator('workflowStepConfigPanel');
    this.stepConfigPanelClose = this.page.testSubj.locator('workflowStepConfigPanelClose');
    this.stepConfigPanelEditName = this.page.testSubj.locator('workflowStepConfigPanelEditName');
    this.stepConfigPanelNameInput = this.page.testSubj.locator('workflowStepConfigPanelNameInput');
    this.stepConfigPanelDiscardModal = this.page.testSubj.locator(
      'workflowStepConfigPanelDiscardModal'
    );
    this.addOptionalFieldButton = this.form.addOptionalFieldButton;
    this.fitViewButton = this.page.testSubj.locator('workflowCanvas-fit-view');
  }

  /** Every "+" insertion control on the canvas: a trigger's own stub, or the one shared by several. */
  wireControls(): Locator {
    return this.page.locator('[data-test-subj^="workflowGraphWireControl-"]');
  }

  /** The paths that join several triggers into one "+", while no step follows them. */
  triggerJoin(): Locator {
    return this.page.testSubj.locator('workflowGraphTriggerJoin');
  }

  /** Opens the trigger picker from the empty-canvas CTA. */
  async openAddTriggerFromEmptyCanvas(): Promise<void> {
    await this.emptyAddTrigger.click();
  }

  /** The wire control matching `spec`, once the graph has laid it out. */
  private async findWireControl(spec: WireInsertSpec): Promise<Locator> {
    const findControlId = () =>
      this.page.evaluate((matchSpec) => {
        const matches = (ctx: Record<string, unknown>): boolean => {
          if (ctx.mode !== matchSpec.mode) return false;
          if (matchSpec.stepName !== undefined && ctx.stepName !== matchSpec.stepName) return false;
          const branch = ctx.branch as { kind?: string; index?: number } | undefined;
          if (matchSpec.branchKind !== undefined && branch?.kind !== matchSpec.branchKind) {
            return false;
          }
          if (matchSpec.branchIndex !== undefined && branch?.index !== matchSpec.branchIndex) {
            return false;
          }
          return true;
        };
        for (const el of Array.from(document.querySelectorAll('[data-insert-context]'))) {
          try {
            const ctx = JSON.parse(el.getAttribute('data-insert-context') ?? '');
            if (matches(ctx)) return el.getAttribute('data-control-id');
          } catch {
            // Not a control for this insertion context — keep looking.
          }
        }
        return null;
      }, spec);
    // The graph lays out again after a panel closes, so the control can appear a moment after the call.
    await expect
      .poll(findControlId, {
        message: `No wire insertion control found for ${JSON.stringify(spec)}`,
        timeout: WIRE_CONTROL_TIMEOUT,
      })
      .not.toBeNull();
    return this.page.locator(`[data-control-id="${await findControlId()}"]`);
  }

  /**
   * Opens the Actions menu from the "+" wire control matching `spec`, by
   * hovering the control's hit-strip (mid-wire controls are hover-revealed,
   * per `workflow_graph_wire_split_control.tsx`) and clicking its button.
   */
  async openAddStepFromWire(spec: WireInsertSpec): Promise<void> {
    const control = await this.findWireControl(spec);
    await control.hover();
    await control.getByTestId('workflowGraphWireAddStep').click();
  }

  /**
   * Same as `openAddStepFromWire`, but the click goes straight to the control without a pointer: a long workflow
   * has controls outside the part of the canvas that is on screen, which a pointer cannot reach.
   */
  async openAddStepFromWireOffscreen(spec: WireInsertSpec): Promise<void> {
    const control = await this.findWireControl(spec);
    await control.getByTestId('workflowGraphWireAddStep').dispatchEvent('click');
  }

  /**
   * Opens the Actions menu to add the first step inside an empty foreach/while group. With the name of the
   * group's step it picks that group's button, so nested groups are not ambiguous.
   */
  async openAddFirstStepInGroup(stepName?: string): Promise<void> {
    if (stepName === undefined) {
      await this.page.testSubj.click('workflowGraphForeachGroupAddFirstStep');
      return;
    }
    await this.page
      .locator(`.react-flow__node[data-id="${graphNodeId(stepName)}"]`)
      .getByTestId('workflowGraphForeachGroupAddFirstStep')
      .click();
  }

  /**
   * Opens the Actions menu to add the first fallback step of a step. Any step type that supports error handling has
   * the error port, until it has a fallback; it does not depend on "Continue on failure". The port is revealed while
   * the node is hovered, so the node is hovered first and the port is then clicked as a user would.
   */
  async openAddFallbackStep(stepName: string): Promise<void> {
    const node = this.page.locator(`.react-flow__node[data-id="${graphNodeId(stepName)}"]`);
    await node.hover();
    await node.getByTestId('workflowGraphPort-error').click();
  }

  /** Opens the Actions menu to add the first step inside an empty section. */
  async openAddFirstStepInSection(): Promise<void> {
    await this.page.testSubj.click('workflowGraphSectionAddFirstStep');
  }

  /** The collapse (expanded section) or expand (collapsed section) toggle of a section, by its label. */
  sectionToggle(label: string, state: 'expanded' | 'collapsed'): Locator {
    return this.page.getByRole('button', {
      name: `${state === 'expanded' ? 'Collapse' : 'Expand'} section ${label}`,
    });
  }

  workflowCallToggle(stepName: string): Locator {
    return this.page.testSubj.locator(`workflowGraphCallToggle-${graphNodeId(stepName)}`);
  }

  workflowCallChild(callName: string, childStepName: string): Locator {
    return this.page.testSubj.locator(
      `workflowGraphNode-${graphNodeId(callName)}/${graphNodeId(childStepName)}`
    );
  }

  /**
   * Picks a step/connector action from the currently open Actions menu by
   * its exact display label. Narrows via the search box first so the match
   * is unambiguous regardless of category nesting.
   */
  async pickActionFromMenu(label: string): Promise<void> {
    await this.actionsMenuSearch.fill(label);
    await this.page.getByRole('option', { name: label, exact: false }).click();
  }

  /**
   * Picks a trigger type from the "Add trigger" menu. Unlike step actions,
   * trigger leaves render directly at the menu's root (no parent category
   * node) — the search box's category-based matching never recurses into
   * root-level leaves, so a trigger can only be picked from the unfiltered
   * root list, not found via `pickActionFromMenu`'s search.
   */
  async pickTrigger(label: string): Promise<void> {
    await this.page.getByRole('option', { name: label, exact: false }).click();
  }

  /** Closes the trigger panel. Its edits are applied as they are made, so there is nothing to save. */
  async closeTriggerPanel(): Promise<void> {
    await this.triggerPanelClose.click();
    await this.triggerPanel.waitFor({ state: 'hidden' });
  }

  /** Locator for a step config field by its YAML path (e.g. `with.index`). */
  stepField(fieldPath: string): Locator {
    return this.form.stepField(fieldPath);
  }

  /**
   * Sets a step field through `writeValue`, which drives whichever control
   * the form renders for it (tags combo box, inline editor, input, JSON
   * editor, ...).
   */
  async setStepFieldValue(fieldPath: string, value: YamlValue): Promise<void> {
    await this.stepField(fieldPath).waitFor();
    if (!(await this.form.writeValue(fieldPath, value))) {
      throw new Error(`the step form has no control for "${fieldPath}"`);
    }
  }

  /** Sets a step field to a JSON object/array value, through `writeValue`. */
  async setStepFieldJSON(fieldPath: string, value: YamlValue): Promise<void> {
    await this.setStepFieldValue(fieldPath, value);
  }

  /** Renames the step currently open in the config panel. */
  async renameCurrentStep(newName: string): Promise<void> {
    await this.stepConfigPanelEditName.click();
    await this.stepConfigPanelNameInput.fill(newName);
    await this.stepConfigPanelNameInput.press('Enter');
  }

  /** Reveals an optional field (hidden behind "Add optional") and returns its locator. */
  async addOptionalField(fieldPath: string): Promise<void> {
    await this.addOptionalFieldButton.click();
    await this.page.testSubj.click(`workflowStepConfigAddOptionalOption-${fieldPath}`);
  }

  /**
   * Removes a previously-revealed optional field. The remove (✕) control is
   * width/opacity-collapsed until the field row is hovered or focused —
   * hovering the field itself also satisfies the row's `:hover`, since the
   * field sits inside it.
   */
  async removeOptionalField(fieldPath: string): Promise<void> {
    await this.stepField(fieldPath).hover();
    await this.page.testSubj.click(`workflowStepConfigRemoveOptional-${fieldPath}`);
  }

  /** Closes the step config flyout (every edit already live-applies to the YAML). */
  async closeStepPanel(): Promise<void> {
    await this.stepConfigPanelClose.click();
  }

  /** Fits the graph to the viewport, for stable screenshots/debugging. Best-effort. */
  async fitView(): Promise<void> {
    if (await this.fitViewButton.isVisible()) {
      await this.fitViewButton.click();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Rebuilding any workflow: what the step form is made of, read from the page, not hard-coded per step type
  // ---------------------------------------------------------------------------------------------

  /**
   * Picks an action from the open Actions menu by its step type (`data.map`), the way a workflow file names it.
   * Returns false when the menu has no such action.
   */
  async pickActionByType(type: string): Promise<boolean> {
    await this.page.testSubj.locator('actionsMenuModal').waitFor();
    if (FLOW_CONTROL_TYPES.has(type)) {
      await this.page.locator('[data-option-id="flowControl"]').click();
    } else {
      await this.actionsMenuSearch.fill(type);
    }
    const option = this.page.locator(`[data-option-id="${type}"]`);
    try {
      await option.waitFor({ state: 'visible', timeout: ACTION_MENU_TIMEOUT });
    } catch {
      await this.page.keyboard.press('Escape');
      return false;
    }
    await option.click();
    await this.stepConfigPanel.waitFor();
    return true;
  }

  /**
   * Opens the Advanced accordion if it is closed. The controls inside are in the page, and have a box, while it is
   * closed, so the state is read from the accordion button. Returns false when the step has no such section.
   */
  async openAdvanced(): Promise<boolean> {
    const button = this.stepConfigPanel.getByRole('button', { name: 'Advanced', exact: true });
    if ((await button.count()) === 0) return false;
    if ((await button.getAttribute('aria-expanded')) !== 'true') {
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    }
    return true;
  }

  /** Retry and continue-on-failure. Returns what went wrong, as `issues`, or `unsupported` when the step has no such section. */
  async setErrorHandling(
    onFailure: ErrorHandlingSpec
  ): Promise<{ unsupported: string[]; issues: string[] }> {
    const problems = { unsupported: [] as string[], issues: [] as string[] };
    if (!(await this.openAdvanced())) {
      problems.unsupported.push('no Advanced section');
      return problems;
    }
    const toggle = async (testSubj: string, on: boolean) => {
      const control = this.page.testSubj.locator(testSubj);
      await control.waitFor();
      if ((await control.getAttribute('aria-checked')) !== String(on)) await control.click();
      try {
        await expect(control).toHaveAttribute('aria-checked', String(on), {
          timeout: TOGGLE_TIMEOUT,
        });
      } catch {
        problems.issues.push(`${testSubj} did not switch ${on ? 'on' : 'off'}`);
      }
    };
    if (onFailure.continue) await toggle('workflowStepConfigErrorContinue', true);
    if (onFailure.retry) {
      await toggle('workflowStepConfigErrorRetry', true);
      const { 'max-attempts': attempts, delay } = onFailure.retry;
      if (attempts !== undefined) {
        await this.form.fillInput(
          this.page.testSubj.locator('workflowStepConfigErrorMaxAttempts'),
          String(attempts)
        );
      }
      if (delay !== undefined) {
        await this.form.fillInput(
          this.page.testSubj.locator('workflowStepConfigErrorDelay'),
          String(delay)
        );
      }
      await this.form.leaveField();
    }
    return problems;
  }

  /** The `match` of each case of a switch step, adding a case row where there is none yet. */
  async setSwitchCases(matches: Array<string | number | boolean>): Promise<void> {
    for (const [index, match] of matches.entries()) {
      const field = this.page.testSubj.locator(`workflowSwitchCaseMatch-${index}`);
      if ((await field.count()) === 0) await this.page.testSubj.click('workflowSwitchCaseAdd');
      await this.form.fillInput(field, String(match));
    }
    await this.form.leaveField();
  }

  /**
   * Closes the step panel. A draft with errors makes the app ask to discard it: the draft is discarded and what the
   * dialog said is returned, so the caller can report it. Returns null when the panel closed without asking.
   */
  async closeStepPanelDiscardingDraft(): Promise<string | null> {
    if ((await this.stepConfigPanel.count()) === 0) return null;
    await this.stepConfigPanelClose.click();
    try {
      await this.stepConfigPanelDiscardModal.waitFor({
        state: 'visible',
        timeout: DISCARD_MODAL_TIMEOUT,
      });
    } catch {
      return null;
    }
    const message = (await this.stepConfigPanelDiscardModal.innerText())
      .replace(/\s+/g, ' ')
      .trim();
    await this.stepConfigPanelDiscardModal
      .getByRole('button', { name: 'Discard', exact: true })
      .click();
    await this.stepConfigPanelDiscardModal.waitFor({ state: 'hidden' });
    return message;
  }

  // ---------------------------------------------------------------------------------------------
  // Rebuilding any workflow: settings and triggers
  // ---------------------------------------------------------------------------------------------

  /**
   * The id of the newest row of a list whose rows carry `<testSubjPrefix><id>`: rows are added at the end, and an
   * added row is the one to fill.
   */
  private async newestRowSuffix(testSubjPrefix: string): Promise<string> {
    await expect(this.page.locator(`[data-test-subj^="${testSubjPrefix}"]`)).not.toHaveCount(0);
    const testSubjs = await this.page
      .locator(`[data-test-subj^="${testSubjPrefix}"]`)
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-test-subj') ?? ''));
    return testSubjs[testSubjs.length - 1].replace(testSubjPrefix, '');
  }

  /** Fills the workflow settings flyout: name, description, tags and constants, then closes it. */
  async fillSettings(settings: {
    name: string;
    description?: string;
    tags?: string[];
    consts?: ConstSpec[];
  }): Promise<void> {
    const { name, description, tags = [], consts = [] } = settings;
    await this.page.testSubj.click('workflowSettingsButton');
    await this.page.testSubj.locator('workflowSettingsFlyout').waitFor();
    await this.form.fillInput(this.page.testSubj.locator('workflowSettingsNameInput'), name);
    if (description) {
      await this.form.fillInput(
        this.page.testSubj.locator('workflowSettingsDescriptionInput'),
        description
      );
    }
    const tagsInput = this.page.testSubj
      .locator('workflowSettingsTagsInput')
      .getByTestId('comboBoxSearchInput');
    for (const tag of tags) {
      await tagsInput.fill(tag);
      await tagsInput.press('Enter');
    }
    if (consts.length > 0) await this.page.testSubj.click('workflowSettingsTab-constants');
    for (const { name: constName, value } of consts) {
      await this.page.testSubj.click('workflowSettingsConstAdd');
      const suffix = await this.newestRowSuffix('workflowSettingsConstName-');
      const last = (part: string) =>
        this.page.testSubj.locator(`workflowSettingsConst${part}-${suffix}`);
      await this.form.fillInput(last('Name'), constName);
      const kind = Array.isArray(value)
        ? 'array'
        : value !== null && typeof value === 'object'
          ? 'object'
          : typeof value;
      if (kind !== 'string') await last('Type').selectOption(kind);
      // The value of every type is a text field; a boolean, number, array or object is written as its JSON.
      await this.form.fillInput(
        last('Value'),
        typeof value === 'string' ? value : JSON.stringify(value)
      );
      await last('Done').click();
    }
    await this.page.testSubj.click('workflowSettingsFlyoutDone');
    await this.page.testSubj.locator('workflowSettingsFlyout').waitFor({ state: 'hidden' });
  }

  /**
   * Adds a trigger of the type shown as `label` in the trigger menu and leaves its panel open. Returns false when
   * the menu has no such trigger. A click that lands before the app is ready is lost, so it is repeated.
   */
  async addTrigger(label: string, isFirst: boolean): Promise<boolean> {
    const modal = this.page.testSubj.locator('actionsMenuModal');
    const opener = isFirst
      ? this.emptyAddTrigger
      : this.page.testSubj.locator('workflowGraphAddTrigger');
    for (let attempt = 0; !(await modal.isVisible()); attempt += 1) {
      if (attempt === ADD_TRIGGER_ATTEMPTS) throw new Error('the trigger menu did not open');
      await opener.click();
      await modal.waitFor({ timeout: TRIGGER_MENU_TIMEOUT }).catch(() => {});
    }
    // A menu row reads "Manual" + its description, so match on how the row starts; "Alert" is not the "Alerting" category.
    const row = modal.getByRole('option', { name: new RegExp(`^${escapeRegExp(label)}\\b`) });
    if ((await row.count()) === 0) {
      await this.page.keyboard.press('Escape');
      return false;
    }
    await row.click();
    await this.page.testSubj.locator('workflowTriggerConfigPanel').waitFor();
    return true;
  }

  /** Adds a scheduled trigger to an empty canvas and leaves its panel open. */
  async addScheduledTrigger(): Promise<void> {
    await this.openAddTriggerFromEmptyCanvas();
    await this.pickTrigger('Scheduled');
  }

  async setTriggerEvery(every: string): Promise<void> {
    await this.setTriggerScheduleMode('interval');
    await this.form.fillInput(this.page.testSubj.locator('workflowTriggerConfigPanelEvery'), every);
  }

  /** The Interval or the Date & time form of a scheduled trigger. */
  async setTriggerScheduleMode(mode: 'interval' | 'calendar'): Promise<void> {
    await this.page.testSubj.click(`workflowTriggerConfigScheduleMode-${mode}`);
  }

  /**
   * Presses the chips that are not in the state wanted. The states of all the chips are read at once: a monthly
   * schedule has 31 of them, and only the ones that differ are clicked.
   */
  private async setScheduleChips(
    testSubjPrefix: string,
    chips: ReadonlyArray<string | number>,
    wanted: ReadonlyArray<string | number>
  ): Promise<void> {
    const pressed = await this.page
      .locator(`[data-test-subj^="${testSubjPrefix}"]`)
      .evaluateAll((els) =>
        els.map((el) => ({
          id: el.getAttribute('data-test-subj'),
          on: el.getAttribute('aria-pressed') === 'true',
        }))
      );
    for (const chip of chips) {
      const testSubj = `${testSubjPrefix}${chip}`;
      const state = pressed.find(({ id }) => id === testSubj);
      if (!state) throw new Error(`no chip ${testSubj}`);
      if (state.on !== wanted.includes(chip)) await this.page.testSubj.click(testSubj);
    }
  }

  /** A Date & time schedule: Repeat, Every, On (days, or days of the month), At and Time zone. */
  async setTriggerCalendarSchedule(schedule: ScheduleFormShape): Promise<void> {
    const control = (part: string) =>
      this.page.testSubj.locator(`workflowTriggerConfigSchedule${part}`);
    await this.setTriggerScheduleMode('calendar');
    await control(`Repeat-${schedule.repeat}`).click();
    await this.form.fillInput(control('Count'), String(schedule.count));
    if (schedule.repeat === 'monthly') {
      await this.setScheduleChips(
        'workflowTriggerConfigScheduleMonthDay-',
        Array.from({ length: 31 }, (_, index) => index + 1),
        schedule.monthDays ?? []
      );
    } else {
      await this.setScheduleChips(
        'workflowTriggerConfigScheduleDay-',
        WEEKDAYS,
        schedule.days ?? []
      );
    }
    await control('Time').fill(schedule.time);
    await control('Timezone').selectOption(schedule.tzid);
  }

  /** One input of the manual trigger: name, type, description, allowed values, and required or default. */
  async addTriggerInput(input: TriggerInputSpec): Promise<void> {
    await this.page.testSubj.click('workflowTriggerConfigInput-add');
    const suffix = await this.newestRowSuffix('workflowTriggerConfigInput-name-');
    const field = (part: string) =>
      this.page.testSubj.locator(`workflowTriggerConfigInput-${part}-${suffix}`);
    await this.form.fillInput(field('name'), input.name);
    await field('type').selectOption(input.type === 'choice' ? 'string' : input.type);
    if (input.description)
      await field('description').fill(String(input.description).slice(0, 2000));
    const allowed = input.options ?? input.enum;
    if (allowed) await field('allowed').fill(allowed.join(', '));
    // Required and the default are independent: each has its own checkbox.
    if (input.required === true) {
      await field('required').check();
    }
    if (input.default !== undefined) {
      await field('hasDefault').check();
      await this.form.fillInput(
        field('default'),
        typeof input.default === 'string' ? input.default : JSON.stringify(input.default)
      );
    }
  }
}
