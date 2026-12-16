/**
 * One check that our app made on a real Jira Cloud site, as the signed receipt it gave. The app put this receipt in
 * the public pull request below, and it is copied from there, character for character. The pages check its signature
 * in the browser and read every number and the day out of it. Nobody types them.
 */
export const RECORDED =
  'AQRiaWIxAE0AiBWnXyC0RHVDstv3gng4HbUNTUL-EPTA9Aa_oklXBiSCG4x-aQZ5PolrSOZIDj4RKM4jZ88p2J95McflYfoZkvZNT1I--Yp2dqnb5O-5dW29' +
  '3P8_uKdrUg4aX5RM3AeTu9_bx10sOpZQcq3yit_qPJs9JGNL5kOvKuQNJSScz7ECs3abot9MxUfDXXz7NTTaTaDrtREjWW_OmmxrIi6e5Vp32HHexg3EiLPe' +
  'y1p32HHexg3EiLPey1p32HHexg3EiLPeywASIQASIQASIYeGCX98tHkcAXUD5ZbBcTIBonzMs0U2PsyhqByeYFkcPgRlVm3qcGw1-mWv3ad55No4op1B12R8' +
  'Am8SqpsaWDEoaerHQJsBa1N0yN-oDdZJOP_puEAVNg0';

/** The pull request that our app opened from inside Jira. Its text holds the receipt above. */
export const PULL_REQUEST = 'https://github.com/StephenSook/backlog-brief/pull/3';

/** What the new address gives without a repair is not in a receipt. This record of the same board says it. */
export const RUN_RECORD = 'https://github.com/StephenSook/before-it-breaks/blob/main/docs/runs/README.md';
