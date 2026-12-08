// app.json holds the config. This file only changes it for the Google Play build
// (DHAN_STORE=play, set by the "play" profile in eas.json):
// - no REQUEST_INSTALL_PACKAGES: Play forbids apps that install their own updates
// - all CPU types, not only arm64: an app bundle sends each phone only the code it needs
module.exports = ({ config }) => {
  const play = process.env.DHAN_STORE === 'play';
  const store = play ? 'play' : 'website';
  if (!play) return { ...config, extra: { ...config.extra, store } };
  return {
    ...config,
    android: {
      ...config.android,
      permissions: (config.android.permissions ?? []).filter(
        (p) => p !== 'android.permission.REQUEST_INSTALL_PACKAGES',
      ),
      blockedPermissions: ['android.permission.REQUEST_INSTALL_PACKAGES'],
    },
    plugins: config.plugins.filter((p) => p !== './plugins/withReducedApkSize.js'),
    extra: { ...config.extra, store },
  };
};
