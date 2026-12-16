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

/** Production app, 16 December 2026. Two sites, in link order. */
export const RECORDED_SET = [
  // one-atlas-tvoe, 4,641 items. From the receipt screen's QR code.
  'AQRiaWIxAE0Kc2FtcGxlIGFwcIgVp18gtER1Q7Lb94J4OB21DU1C_hD0wPQGv6JJVwYkghuMfmkGeT6Ja0jmSA4-ESjOI2fPKdifeTHH5WH6GZL2TU9SPvmK' +
  'dnap2-TvuXVtvdz_P7ina1IOGl-UTNwHk7vf28ddLDqWUHKt8orf6jybPSRjS-ZDryrkDSUknM-xArN2m6LfTMVHw118-zU02k2g67URI1lvzppsayIunuVa' +
  'd9hx3sYNxIiz3stad9hx3sYNxIiz3stad9hx3sYNxIiz3ssAEiEAEiEAEiGHhgl_fLR5HAF1A-WWwXEyAaJ8zLMsNj4uY5ZPDXDx8MOhZowapMWAGNWWVs6i' +
  '_kqyevklrz06IyeaRcf_b_jEYFVDjAKrgKnNq-A48K8ZdG1oM76nkzUN',
  // stephensookra, 60 items. From the receipt link in the issue description.
  'AQRiaWIxAE0Kc2FtcGxlIGFwcIgVp18gtER1Q7Lb94J4OB21DU1C_hD0wPQGv6JJVwYkghuMfmkGeT6Ja0jmSA4-ESjOI2fPKdifeTHH5WH6GZLt6EowR-HJ' +
  'nJ9trDLWZU1mJXePqv18VoRg_l7lSS2owtT_FoR-QPcsYWGy0XpK2R06YEVcQ1TwiuTu_jiSSlJOutBGnzRqwECY4pfgPABmX0hntWCwE4EE-91h2-f5fytP' +
  '0rG1u_k5hk3WubRP0rG1u_k5hk3WubRP0rG1u_k5hk3WubQAADwAADwAADyHhgl_fLR5HAF1A-WWwXEyAaJ8x3U3Nj4yHuNjDH4U5QkHX3pdt8d_Uc9SPKeS' +
  '775Sth8B6uA6mQxCV4euS14p8Jkk4OrUqTOwmJXC6p_CXL7QrhcoxcwK',
].join('~');

/** The pull request that our app opened from inside Jira. Its text holds the receipt above. */
export const PULL_REQUEST = 'https://github.com/StephenSook/backlog-brief/pull/3';

/** What the new address gives without a repair is not in a receipt. This record of the same board says it. */
export const RUN_RECORD = 'https://github.com/StephenSook/before-it-breaks/blob/main/docs/runs/README.md';
