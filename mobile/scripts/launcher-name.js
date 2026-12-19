const { withStringsXml } = require('expo/config-plugins');

// Keep the short launcher label separate from the full app name.
module.exports = config => withStringsXml(config, mod => {
  const label = mod.modResults.resources.string.find(item => item.$.name === 'app_name');
  if (!label) throw Error('Missing Android app name');
  label._ = config.ios.infoPlist.CFBundleDisplayName;
  return mod;
});
