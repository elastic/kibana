# @kbn/workflows-form-renderer

Draws a workflow form (a JSON Schema plus layout hints) as a real form, with RJSF and EUI.
One renderer for every surface that shows a form: the public Workflow Forms page, the form editor
preview, and the resume modal of a `waitForInput` step.

- `WorkflowFormContent` is the form. It is large (RJSF), so surfaces of the main app load it
  through `WorkflowForm` in `@kbn/workflows-ui`, which keeps it in an on-demand chunk. Do not
  import this package as a value from anywhere else in `@kbn/workflows-ui`.
- The package must not load Ajv: it compiles schemas with `new Function`, which the CSP of the
  public form page forbids. Values are checked with the shared validator of `@kbn/workflows`.
