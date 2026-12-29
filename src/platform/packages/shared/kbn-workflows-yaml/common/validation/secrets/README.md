# Secrets in a workflow

Where and how a workflow may use a secret, and where each rule is checked. One set of rules serves
the editor, the save and the run, so that a workflow the editor accepts is one the server saves as
valid and runs.

## Rules

A secret is written `{{ secrets.name }}`, or `${{ secrets.name }}` for the whole value.

| Rule | Problem | Rule ID |
| --- | --- | --- |
| Only in the `with` of a step whose type is in `STEP_TYPES_THAT_CAN_USE_SECRETS`, today `http` only. Not in another field of a step, nor in a section such as `consts`. | `misplaced` | `secretMisplaced` |
| Not in a value marked with a YAML anchor, `&name`: an alias, `*name`, could repeat it anywhere. | `anchored` | `secretInAnchor` |
| Only as it is: no filter, comparison, condition or other expression, and in a text with no `{% %}` tag. A computed name, as in `secrets[foreach.item]`, is not as it is. | `transformed` | `secretTransformed` |
| A name that can be a secret's, as `isValidSecretName` of `@kbn/secrets` says. | | `invalidSecretName` |
| At most `SECRETS_MAX_PER_RESOLVE` (100) different names in a workflow. | | `tooManySecrets` |
| A workflow shared across all spaces uses no secret, because each secret belongs to one space. | | none, see below |

`findSecretUses` (`secret_uses.ts`) finds every text that uses secrets, with the names it writes
and the first of the rules with a problem that it breaks. `secret_templates.ts` reads the Liquid of
one text. The rules on names and on their count, the rule IDs and the messages are in
`workflows_management` (`common/lib/find_secret_problems.ts`,
`common/lib/secret_problem_messages.ts`).

## Where they are checked

Nothing is checked while secrets are disabled: `secrets` is then an unknown variable, as before.
The server tells the browser that secrets are enabled with the `workflowsSecrets` UI capability.

- **Editor:** a marker of owner `secret-validation` for each broken rule, at the `{{ }}` that breaks
  it, or at the whole text when no single one does, as with a `{% %}` tag. A secret that exists and
  breaks no rule is highlighted as a valid variable is, with its description on hover. References
  to secrets get no unknown-variable marker.
- **Save and import:** a broken rule makes the workflow invalid, so it is saved disabled. The
  validation API reports the same problems.
- **A workflow shared across all spaces:** saving one that uses a secret fails with a
  `WorkflowValidationError`, except to turn it off. Managed workflows install there, so the install
  fails too.
- **Run:** before any step runs, the execution engine checks the YAML of the run with
  `findSecretUses`, and a broken rule fails the run. A workflow saved while secrets were disabled
  can break one. Reading the secrets then fails on an invalid name, on too many names, and in a
  workflow shared across all spaces. See
  [secrets in workflow runs](../../../../../../../../x-pack/platform/plugins/shared/workflows_execution_engine/server/secrets/README.md).

## What only the editor does

- **Unknown name** (`unknownSecret`, a warning): a name that matches no secret of the space. The
  workflow stays valid and the server does not check it, because the secret can be created after
  the workflow is saved, imported or installed; the run fails unless it is. The list of secrets is
  shared with the secrets page, so creating a secret clears the warning. If the list fails to load,
  no name is reported.
- **Suggestions:** in the `with` of a step that can use secrets, completion suggests `secrets` and
  the name and description of each secret (`isInSecretsInput`). It reads the text as it is when
  completion opens, because the document of the editor is parsed a moment later.
