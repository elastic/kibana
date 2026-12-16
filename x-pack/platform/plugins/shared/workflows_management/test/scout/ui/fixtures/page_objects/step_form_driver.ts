/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeRegExp } from 'lodash';
import type { Locator, ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import type { YamlObject, YamlValue } from '../workflow_yaml_types';
import { isObject } from '../workflow_yaml_types';

/** What a step form field turned out to be, read from the page. */
type StepControlKind =
  | 'keyvalue'
  | 'json'
  | 'text'
  | 'text-input'
  | 'esql'
  | 'switch'
  | 'number'
  | 'tags'
  | 'dropdown';

interface StepControlDescription {
  tag: string;
  role: string | null;
  mode: string | null;
  language: string | null;
  inputType: string | null;
  tags: boolean;
  singleCombo: boolean;
  keyValue: boolean;
  sourceToggle: boolean;
  hasExpand: boolean;
}

const STEP_PANEL_SUBTITLE = 'workflowStepConfigPanelTypeSubtitle';
const OPTIONAL_MENU_TIMEOUT = 3_000;
const PICKER_TIMEOUT = 2_000;

/** A value that is one `{{ ref }}` or `${{ ref }}` and nothing else. */
const isWholeReference = (value: YamlValue): value is string =>
  typeof value === 'string' &&
  /^\s*\$?\{\{[\s\S]*\}\}\s*$/.test(value) &&
  (value.match(/\{\{/g) ?? []).length === 1;

const referenceExpression = (reference: string): string =>
  reference
    .trim()
    .replace(/^\$?\{\{/, '')
    .replace(/\}\}$/, '')
    .trim();

const hasFilter = (reference: string): boolean => referenceExpression(reference).includes('|');

/** `steps['a-b'].output` and `steps.a-b.output` are the same path; the data picker lists the dotted one. */
const toDottedPath = (expression: string): string =>
  expression.replace(/\[\s*(['"])(.*?)\1\s*\]/g, '.$2').replace(/\s+/g, '');

/** What kind of control a step form field is, from what the page shows of it. */
const classifyControl = (control: StepControlDescription): StepControlKind => {
  if (control.keyValue) return 'keyvalue';
  if (control.mode) return control.language === 'json' ? 'json' : 'text';
  // Editors that are always mounted (no read mode): ES|QL, and the JSON + Liquid source of data.parseJson.
  if (control.language === 'esql' || control.language === 'json-liquid') return 'esql';
  if (control.role === 'switch') return 'switch';
  if (control.tag === 'INPUT' && control.inputType === 'number') return 'number';
  if (control.singleCombo) return 'dropdown';
  if (control.tags) return 'tags';
  if (control.tag === 'INPUT') return 'text-input';
  return 'dropdown';
};

/**
 * Drives the controls of the step configuration form: whichever control a field renders (inline editor, input,
 * switch, tags, dropdown, key/value rows, the Fixed | Data switch), it is read from the page and written the way a
 * user would. It knows the form's test ids and nothing of the canvas, the Actions menu or the rebuild fixtures.
 */
export class StepFormDriver {
  public readonly addOptionalFieldButton: Locator;

  constructor(private readonly page: ScoutPage) {
    this.addOptionalFieldButton = this.page.testSubj.locator('workflowStepConfigAddOptionalField');
  }

  /** Locator for a step config field by its YAML path (e.g. `with.index`). */
  stepField(fieldPath: string): Locator {
    return this.page.testSubj.locator(`workflowStepConfigField-${fieldPath}`);
  }

  /** Clicks the panel's subtitle, which is where a field is left: Tab is swallowed by the editors, Escape closes the panel. */
  async leaveField(): Promise<void> {
    await this.page.testSubj.click(STEP_PANEL_SUBTITLE);
  }

  /**
   * Replaces the content of the focused code editor with `text`. The text goes in as a dispatched paste: typing a
   * `{{` opens the reference picker, and `keyboard.insertText` is truncated by the editor's hidden textarea.
   */
  private async pasteIntoFocusedEditor(text: string): Promise<void> {
    // A field in read mode becomes an editor after the click; selecting before it has focus would select nothing,
    // and the paste would be added to the old content instead of replacing it.
    await this.page.waitForFunction(() => !!document.activeElement?.closest('.monaco-editor'));
    // Control, not Meta: on macOS the editor does not take Meta+A from the browser's automation, and it does take Control+A.
    await this.page.keyboard.press('Control+A');
    await this.page.evaluate((value) => {
      const data = new DataTransfer();
      data.setData('text/plain', value);
      document.activeElement?.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      );
    }, text);
  }

  /** Replaces the text of an input. A test id can sit on a wrapper around the input, so the input inside is filled. */
  async fillInput(field: Locator, text: string): Promise<void> {
    const isInput = await field.evaluate((el) => ['INPUT', 'TEXTAREA'].includes(el.tagName));
    const input = isInput ? field : field.locator('input, textarea');
    await input.fill(text);
    // Some of these fields keep their value until they lose focus.
    await input.evaluate((el) => (el as HTMLElement).blur());
  }

  private async describeControl(fieldPath: string): Promise<StepControlDescription | null> {
    return this.page.evaluate((id) => {
      const subject = (suffix: string) =>
        document.querySelector(`[data-test-subj="workflowStepConfigField-${id}${suffix}"]`);
      const el = subject('');
      if (!el) return null;
      return {
        tag: el.tagName,
        role: el.getAttribute('role'),
        mode: el.getAttribute('data-mode'),
        language: el.getAttribute('data-language'),
        inputType: el.getAttribute('type'),
        tags: !!el.querySelector('[data-test-subj="comboBoxSearchInput"]'),
        singleCombo: !!el.querySelector('.euiComboBox__inputWrap--plainText'),
        keyValue: !!subject('-add'),
        sourceToggle: !!subject('-source'),
        hasExpand: !!el
          .closest('.workflowStepConfigFieldRow')
          ?.querySelector('[data-test-subj="workflowStepConfigDataReferenceExpand"]'),
      };
    }, fieldPath);
  }

  /** Adds an optional field through "Add optional". Returns false when the form has no such optional field. */
  private async revealOptionalField(fieldPath: string): Promise<boolean> {
    if (!(await this.addOptionalFieldButton.isVisible())) return false;
    await this.addOptionalFieldButton.click();
    const option = this.page.testSubj.locator(`workflowStepConfigAddOptionalOption-${fieldPath}`);
    try {
      await option.waitFor({ state: 'visible', timeout: OPTIONAL_MENU_TIMEOUT });
    } catch {
      await this.page.keyboard.press('Escape');
      return false;
    }
    await option.click();
    try {
      await this.stepField(fieldPath).waitFor({ timeout: OPTIONAL_MENU_TIMEOUT });
    } catch {
      return false;
    }
    return true;
  }

  /**
   * Writes `value` into the form control at `fieldPath`, whatever kind of control it is. Returns false when the
   * form has no control for it. A failure to drive a control that is there is thrown.
   */
  async writeValue(
    fieldPath: string,
    value: YamlValue,
    { mustBePicked = false }: { mustBePicked?: boolean } = {}
  ): Promise<boolean> {
    let description = await this.describeControl(fieldPath);
    if (!description && !(await this.revealOptionalField(fieldPath))) return false;
    description = description ?? (await this.describeControl(fieldPath));
    if (!description) return false;
    const kind = classifyControl(description);
    // Controls with a Fixed | Data switch take a whole reference from the data picker.
    if (description.sourceToggle && isWholeReference(value) && kind !== 'text' && kind !== 'json') {
      if (hasFilter(value)) await this.writeTypedReference(fieldPath, value);
      else await this.writeWholeReference(fieldPath, value);
      return true;
    }
    switch (kind) {
      case 'keyvalue':
        if (!isObject(value)) throw new Error('key/value rows need an object');
        await this.writeKeyValue(fieldPath, value);
        break;
      case 'json':
        await this.writeText(fieldPath, JSON.stringify(value), description);
        break;
      case 'text':
      case 'text-input':
        await this.writeText(
          fieldPath,
          typeof value === 'string' ? value : JSON.stringify(value),
          description
        );
        break;
      case 'esql':
        await this.stepField(fieldPath).click();
        await this.pasteIntoFocusedEditor(String(value));
        await this.leaveField();
        break;
      case 'switch':
        await this.writeSwitch(fieldPath, value === true);
        break;
      case 'number':
        await this.fillInput(this.stepField(fieldPath), String(value));
        await this.leaveField();
        break;
      case 'tags':
        await this.writeTags(fieldPath, value);
        break;
      case 'dropdown':
        await this.writeDropdown(fieldPath, String(value), mustBePicked);
        break;
    }
    return true;
  }

  /** Pastes `text` into the editor of the expanded field (the sub-flyout), then goes back. */
  private async writeInSubFlyout(text: string): Promise<void> {
    await this.page.testSubj
      .locator('workflowFieldEditorSubFlyoutEditorPane')
      .locator('.monaco-editor')
      .click();
    await this.pasteIntoFocusedEditor(text);
    await this.page.testSubj.click('workflowFieldEditorSubFlyoutBack');
  }

  private async writeText(
    fieldPath: string,
    text: string,
    description: StepControlDescription,
    forceExpand = false
  ): Promise<void> {
    const field = this.stepField(fieldPath);
    if ((text.includes('\n') || forceExpand) && description.hasExpand) {
      await this.page
        .locator('.workflowStepConfigFieldRow')
        .filter({ has: field })
        .getByTestId('workflowStepConfigDataReferenceExpand')
        .click();
      await this.writeInSubFlyout(text);
      return;
    }
    await field.click();
    if (description.tag === 'INPUT' || description.tag === 'TEXTAREA') {
      await this.fillInput(field, text);
    } else {
      await this.pasteIntoFocusedEditor(text.replace(/\n/g, ' '));
    }
    await this.leaveField();
  }

  private async writeSwitch(fieldPath: string, wanted: boolean): Promise<void> {
    const field = this.stepField(fieldPath);
    if ((await field.getAttribute('aria-checked')) !== String(wanted)) await field.click();
    await expect(field).toHaveAttribute('aria-checked', String(wanted));
  }

  private async isOptionListOpen(): Promise<boolean> {
    return (await this.page.locator('[role="option"]:visible').count()) > 0;
  }

  /**
   * `mustBePicked` is for a value the list has to offer (the id of a connector that exists): it is picked, never
   * typed, so a list that lost it fails the test. Any other value that the list does not offer is typed.
   */
  private async writeDropdown(
    fieldPath: string,
    value: string,
    mustBePicked: boolean
  ): Promise<void> {
    const field = this.stepField(fieldPath);
    // Choosing a variant can already have set it (the `type` of a union), and its list does not offer the chosen option again.
    const selected = await field.evaluate(
      (el) =>
        el.querySelector('input')?.value ||
        (el.textContent ?? '').match(/Selected\. (.*?)\. Press Backspace/)?.[1]
    );
    if (selected === value) return;
    // The list of the previous dropdown can still be open, and a click then only closes it. Escape closes a list,
    // but with none open it closes the panel.
    if (await this.isOptionListOpen()) await this.page.keyboard.press('Escape');
    await field.click();
    // The connector list shows `name • id`, so a connector is found by its id at the end of the label.
    const option = this.page
      .getByRole('option', { name: value, exact: true })
      .or(this.page.getByRole('option', { name: new RegExp(`• ${escapeRegExp(value)}$`) }))
      .or(this.page.getByRole('menuitem', { name: value, exact: true }));
    try {
      await option.waitFor({ state: 'visible', timeout: OPTIONAL_MENU_TIMEOUT });
    } catch {
      if (mustBePicked) {
        if (await this.isOptionListOpen()) await this.page.keyboard.press('Escape');
        throw new Error(`the list does not offer "${value}"`);
      }
      // A dropdown that takes any text (a connector id) has no row for a value it does not list: it is typed.
      const search = field.getByTestId('comboBoxSearchInput');
      if ((await search.count()) > 0) {
        await search.fill(value);
        await search.press('Enter');
        const typed = await field.evaluate(
          (el) => el.querySelector('input')?.value || el.textContent || ''
        );
        if (typed.includes(value)) return;
      }
      if (await this.isOptionListOpen()) await this.page.keyboard.press('Escape');
      throw new Error(`no option "${value}"`);
    }
    await option.click();
  }

  private async writeTags(fieldPath: string, value: YamlValue): Promise<void> {
    const input = this.stepField(fieldPath).getByTestId('comboBoxSearchInput');
    for (const tag of [value].flat()) {
      await input.fill(String(tag));
      await input.press('Enter');
    }
  }

  /** Rows of name / value. A value that is not text is written as JSON, which the cell takes as-is. */
  private async writeKeyValue(fieldPath: string, rows: YamlObject): Promise<void> {
    let index = 0;
    for (const [key, value] of Object.entries(rows)) {
      await this.stepField(`${fieldPath}-add`).click();
      await this.stepField(`${fieldPath}-key-${index}`).pressSequentially(key);
      const cell = this.stepField(`${fieldPath}-value-${index}`);
      if ((await cell.getAttribute('data-mode')) === 'read') await cell.click();
      await this.pasteIntoFocusedEditor(
        typeof value === 'string' ? value.replace(/\n/g, ' ') : JSON.stringify(value)
      );
      await this.leaveField();
      index += 1;
    }
  }

  /** A whole `${{ x }}` in a field that has a Fixed | Data switch: switch to Data and pick that exact path. */
  private async writeWholeReference(fieldPath: string, value: string): Promise<void> {
    const wanted = toDottedPath(referenceExpression(value));
    await this.stepField(`${fieldPath}-source-data`).click();
    await this.stepField(`${fieldPath}-pick`).click();
    const search = this.page.testSubj.locator('workflowDataReferenceSearch');
    await search.fill(wanted);
    const row = this.page.testSubj.locator(`workflowDataReferenceRow-${wanted}`);
    try {
      await row.waitFor({ state: 'visible', timeout: PICKER_TIMEOUT });
    } catch {
      // The picker only lists the fields an output declares. A deeper path under a step it does list is typed instead.
      const prefix = wanted.split('.').slice(0, 2).join('.');
      let hasPrefix = false;
      if (prefix !== wanted) {
        await search.fill(prefix);
        const rows = this.page.locator(
          `[data-test-subj="workflowDataReferenceRow-${prefix}"], [data-test-subj^="workflowDataReferenceRow-${prefix}."]`
        );
        hasPrefix = await expect(rows)
          .not.toHaveCount(0, { timeout: PICKER_TIMEOUT })
          .then(
            () => true,
            () => false
          );
      }
      await this.page.keyboard.press('Escape');
      if (hasPrefix) return this.writeTypedReference(fieldPath, value);
      const offered = await this.page
        .locator('[data-test-subj^="workflowDataReferenceRow-"]')
        .evaluateAll((els) =>
          els
            .slice(0, 3)
            .map((el) =>
              el.getAttribute('data-test-subj')?.replace('workflowDataReferenceRow-', '')
            )
        );
      throw new Error(
        `the picker does not offer ${wanted}${
          offered.length ? ` (it offers ${offered.join(', ')})` : ''
        }`
      );
    }
    await row.click();
  }

  /**
   * A whole reference the data picker cannot pick (it has a filter, or goes deeper than the output the picker lists),
   * so it goes in as text on the Fixed side: through the expanded editor where the control has one, typed as an entry
   * in a list. A number, a yes/no and a dropdown have no editor on the Fixed side, but their Data box has an expand
   * control that opens one, and a reference written there keeps its type.
   */
  private async writeTypedReference(fieldPath: string, value: string): Promise<void> {
    await this.stepField(`${fieldPath}-source-fixed`).click();
    const description = await this.describeControl(fieldPath);
    if (!description) throw new Error('the control disappeared after switching to Fixed');
    const kind = classifyControl(description);
    if (kind === 'number' || kind === 'switch' || kind === 'dropdown') {
      await this.stepField(`${fieldPath}-source-data`).click();
      await this.stepField(`${fieldPath}-expand`).click();
      await this.writeInSubFlyout(value);
      return;
    }
    if (kind === 'json' && description.hasExpand) {
      return this.writeText(fieldPath, JSON.stringify(value), description, true);
    }
    if (kind === 'tags') return this.writeTags(fieldPath, value);
    throw new Error(
      `the reference cannot be typed: the ${kind} control has no editor that takes it`
    );
  }

  /** A `with` whose fields are alternative shapes (a "Fields" group): picks the shape that has the most of the given keys. */
  async chooseVariantFor(withKeys: string[]): Promise<void> {
    const variantIds = await this.stepField('with-variantGroup-variants')
      .locator('button')
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('data-test-subj') ?? '')
      );
    const choose = async (variantId: string) => {
      const button = this.page.testSubj.locator(variantId);
      await button.click();
      // The fields of the chosen shape are rendered in the same update that marks the button.
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    };
    let best = { score: -1, variantId: '' };
    for (const variantId of variantIds) {
      await choose(variantId);
      let score = 0;
      for (const key of withKeys) {
        if ((await this.stepField(`with.${key}`).count()) > 0) score += 1;
      }
      if (score > best.score) best = { score, variantId };
    }
    if (variantIds.length > 0) await choose(best.variantId);
  }
}
