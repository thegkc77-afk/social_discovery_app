const fs = require('fs');
const path = require('path');
const { withGradleProperties, withDangerousMod } = require('expo/config-plugins');

/**
 * Release build settings for Android.
 *
 * 1. arm64-v8a only. The APK used to carry native libraries for four CPU
 *    types, three of which exist for emulators; a phone installs one of them
 *    and pays for all four in download size.
 * 2. R8 with resource shrinking, so unused Java/Kotlin code and unused
 *    resources are dropped from the release build.
 *
 * Both settings live in the generated android project, so they are applied
 * here rather than by editing files that `expo prebuild` rewrites.
 */
const GRADLE_PROPERTIES = {
  reactNativeArchitectures: 'arm64-v8a',
  // The Expo template gates minifyEnabled on this property name, and resource
  // shrinking only happens when minify is on, so both are needed.
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'true',
};

/**
 * R8 cannot see classes that libraries look up by name at runtime. Everything
 * else is covered by the consumer rules each library ships, so this stays
 * short on purpose: over-keeping would give back the size this is meant to
 * save.
 */
const PROGUARD_MARKER = '# --- VibeMatch release keeps ---';
const PROGUARD_RULES = `
${PROGUARD_MARKER}
-keep class expo.modules.** { *; }
-keep class com.reactnativegooglesignin.** { *; }
-keep class com.google.android.gms.auth.** { *; }
-keep class com.google.android.gms.common.** { *; }
-keep class com.swmansion.** { *; }
-keep class com.horcrux.svg.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }
`;

function setProperty(items, key, value) {
  const existing = items.find((item) => item.type === 'property' && item.key === key);
  if (existing) {
    existing.value = value;
    return;
  }
  items.push({ type: 'property', key, value });
}

module.exports = function withAndroidReleaseBuild(config) {
  config = withGradleProperties(config, (cfg) => {
    for (const [key, value] of Object.entries(GRADLE_PROPERTIES)) {
      setProperty(cfg.modResults, key, value);
    }
    return cfg;
  });

  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      let current = '';
      try {
        current = fs.readFileSync(file, 'utf8');
      } catch {
        // No template rules file: the block below is still written.
      }
      if (!current.includes(PROGUARD_MARKER)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, current + PROGUARD_RULES);
      }
      return cfg;
    },
  ]);
};
