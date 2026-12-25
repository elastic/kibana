/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/* eslint-disable @kbn/eslint/module_migration */
import * as monaco from 'monaco-editor/editor/editor.api.js';

import 'monaco-editor/base/common/worker/webWorker';
import 'monaco-editor/platform/webWorker/browser/webWorkerService';

import 'monaco-editor/editor/browser/coreCommands.js';
import 'monaco-editor/editor/browser/widget/codeEditor/codeEditorWidget.js';

import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js'; // Needed for word-wise char navigation
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js'; // Needed for enabling shortcuts of removing/joining/moving lines
import 'monaco-editor/editor/contrib/folding/browser/folding.js'; // Needed for folding
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'; // Needed for suggestions
import 'monaco-editor/editor/contrib/inlineCompletions/browser/inlineCompletions.contribution.js'; // Needed for inline completions
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution.js'; // Needed for hover
import 'monaco-editor/editor/contrib/parameterHints/browser/parameterHints.js'; // Needed for signature
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js'; // Needed for brackets matching highlight
import 'monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter.js'; // Needed for document highlight (occurrences)
import 'monaco-editor/editor/contrib/links/browser/links.js'; // Needed for clickable links with Cmd/Ctrl+Click

import 'monaco-editor/editor/contrib/codeAction/browser/codeAction.js';
import 'monaco-editor/editor/contrib/codeAction/browser/codeActionCommands.js';
import 'monaco-editor/editor/contrib/codeAction/browser/codeActionContributions.js';
// import 'monaco-editor/editor/contrib/codeAction/browser/codeActionKeybindingResolver.js';
import 'monaco-editor/editor/contrib/codeAction/browser/codeActionMenu.js';
import 'monaco-editor/editor/contrib/codeAction/browser/codeActionModel.js';
import 'monaco-editor/editor/contrib/comment/browser/comment.js'; // Needed for CMD+/ comment toggling

import 'monaco-editor/editor/contrib/find/browser/findController'; // Needed for Search bar functionality
import 'monaco-editor/editor/standalone/browser/inspectTokens/inspectTokens.js'; // Needed for inspect tokens functionality
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js'; // Needed for enabling custom Monaco context menu
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js'; // Needed for native Cut/Copy/Paste context menu actions (#284086)
import 'monaco-editor/editor/contrib/codelens/browser/codelensController.js'; // Needed for CodeLens actions (workflow page trigger)

// Register services required by contributions that may be loaded elsewhere (e.g. editor.all).
// Without these, CodeLensContribution, InlayHintsController, and DropIntoEditorController
// fail with "depends on UNKNOWN service" when StandaloneServices.initialize() already ran.
import 'monaco-editor/editor/contrib/codelens/browser/codeLensCache.js';
import 'monaco-editor/editor/contrib/inlayHints/browser/inlayHintsController.js';
import 'monaco-editor/editor/common/services/treeViewsDndService.js';

import 'monaco-editor/language/json/monaco.contribution.js';
import 'monaco-editor/languages/definitions/javascript/register'; // Needed for basic javascript support
import 'monaco-editor/languages/definitions/xml/register'; // Needed for basic xml support
import 'monaco-editor/languages/definitions/yaml/register'; // Needed for yaml support
import 'monaco-editor/languages/definitions/liquid/register'; // Needed for liquid template support

// Patches `monaco.editor` with Kibana's theming methods (e.g. `registerLanguageThemeResolver`),
// which consumers of `monaco` rely on being present.
import './languages/theming';

// config for supported base languages
export {
  conf as cssConf,
  language as cssLanguage,
} from 'monaco-editor/languages/definitions/css/css.js';
export {
  conf as markdownConf,
  language as markdownLanguage,
} from 'monaco-editor/languages/definitions/markdown/markdown.js';
export {
  conf as yamlConf,
  language as yamlLanguage,
} from 'monaco-editor/languages/definitions/yaml/yaml.js';
export { jsonDefaults } from 'monaco-editor/languages/features/json/register.js';

export {
  CODE_EDITOR_DEFAULT_THEME_ID,
  initializeRegisteredLanguagesTheme,
} from './languages/theming';

export {
  MenuId,
  MenuRegistry,
  type MenuItem,
} from 'monaco-editor/platform/actions/common/actions.js';

export { HoverParticipantRegistry } from 'monaco-editor/editor/contrib/hover/browser/hoverTypes.js';
export { isCancellationError, CancellationError } from 'monaco-editor/base/common/errors.js';
export { monaco };
