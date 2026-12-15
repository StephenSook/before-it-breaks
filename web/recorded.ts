/**
 * One check that our app made on a real Jira Cloud site, as the signed receipt it gave. The app put this receipt in
 * the public pull request below, and it is copied from there, character for character. The pages check its signature
 * in the browser and read every number and the day out of it. Nobody types them.
 */
export const RECORDED =
  'AQRkZXYxAE0AIsCPlWoXfYrYxRpBoApr_OlCgD166N0zuDmMkPjxbguCG4x-aQZ5PolrSOZIDj4RKM4jZ88p2J95McflYfoZkr6nZ0YhaQAuRtWkYnNF2sS3' +
  'sXODA4P-FXjyEDcn4MSU2LxxEItG8QcZJU5ITnzMRiw1EWiK5LjQUac4FLx2kzalS3RtyvoXfdg2SMA9aSUAsJMfdC1d-slSGqt4ecFpgh3eBg0VJPTnkdGq' +
  'Fh3eBg0VJPTnkdGqFh3eBg0VJPTnkdGqFgASIQASIQASIZmxbJHuZbh7EM8f7YBjINwBonXdiW42PgC3Fpwm8pVcTj-UW2uuV14pGlFK3L0XuMDLR3S4eY0A' +
  'eayGzxEWNUmHM-mGWx6mhGy80tUN7Gys2kab3buBSQg';

/** The pull request that our app opened from inside Jira. Its text holds the receipt above. */
export const PULL_REQUEST = 'https://github.com/StephenSook/backlog-brief/pull/1';

/** What the new address gives without a repair is not in a receipt. This record of the same board says it. */
export const RUN_RECORD = 'https://github.com/StephenSook/before-it-breaks/blob/main/docs/runs/README.md';
