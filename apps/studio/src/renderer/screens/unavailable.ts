// Reasons shown next to every unavailable action. Fixed by the PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY authorization.
export const NOT_AUTHORIZED = Object.freeze({
  generator: 'Not authorized: automatic phantom generation (Candidate Generator) is outside this phase.',
  realOs: 'Not authorized: real OS execution is outside this phase.',
  sharing: 'Not authorized: creating or uploading a share package is outside this phase.',
  publicSummary: 'Not authorized: public verification summaries are outside this phase.',
  export: 'Not authorized: exporting evidence outside the bundle folder is outside this phase.',
});

export const NOT_INTEGRATED = Object.freeze({
  runner: 'Not integrated: the Task B Runner is not connected to Studio, so no trial can run.',
  rerunTrials: 'Not integrated: re-running R0/R1/P0/P1 trials needs the Runner, which is not connected.',
});

export const DISABLED = Object.freeze({
  measured: 'Disabled: measured verification is turned off in the Verifier policy.',
});
