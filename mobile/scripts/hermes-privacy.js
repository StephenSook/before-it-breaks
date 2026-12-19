const { withXcodeProject } = require('expo/config-plugins');

// This runtime imports stat and fstat without a manifest. Add one to the staged copy
// before CocoaPods embeds and signs it. Keep any manifest a newer release supplies.
module.exports = config => withXcodeProject(config, mod => {
  const project = mod.modResults;
  const { uuid, firstTarget } = project.getFirstTarget();
  const name = 'Include the runtime privacy manifest';
  if (project.buildPhase(name, uuid)) return mod;

  const runtime = '$(PODS_XCFRAMEWORKS_BUILD_DIR)/hermes-engine/Pre-built/hermesvm.framework';
  project.addBuildPhase([], 'PBXShellScriptBuildPhase', name, uuid, {
    inputPaths: ['"$(SRCROOT)/../scripts/hermes/PrivacyInfo.xcprivacy"', '"' + runtime + '/hermesvm"'],
    outputPaths: ['"' + runtime + '/PrivacyInfo.xcprivacy"'],
    shellPath: '/bin/sh',
    shellScript: 'test -f "$SCRIPT_OUTPUT_FILE_0" || cp "$SCRIPT_INPUT_FILE_0" "$SCRIPT_OUTPUT_FILE_0"',
  });
  // A project that has already installed pods can have the embed step in place.
  const phases = firstTarget.buildPhases;
  const embed = phases.findIndex(phase => phase.comment === '[CP] Embed Pods Frameworks');
  if (embed >= 0) phases.splice(embed, 0, phases.pop());
  return mod;
});
