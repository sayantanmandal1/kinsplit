const { withAppBuildGradle } = require("expo/config-plugins");

module.exports = config => withAppBuildGradle(config, mod => {
  if (mod.modResults.language !== "groovy") throw new Error("KinSplit signing requires the Expo Groovy Android template.");
  const marker = "// KINSPLIT_RELEASE_SIGNING";
  if (mod.modResults.contents.includes(marker)) return mod;
  // SECURITY_NOTE: never allow Expo's debug keystore fallback to sign a release; secrets only enter Gradle via CI environment.
  mod.modResults.contents += `
${marker}
if (System.getenv("KINSPLIT_NATIVE_TEST") == "true") {
    react { debuggableVariants = [] }
    android { buildTypes { debug { debuggable false } } }
    androidComponents.onVariants(androidComponents.selector().withBuildType("debug")) {
        tasks.named("createBundleDebugJsAndAssets", com.facebook.react.tasks.BundleHermesCTask).configure {
            devEnabled.set(true)
        }
    }
}
def releaseKey = System.getenv("KINSPLIT_RELEASE_KEYSTORE")
if (releaseKey) {
    ["KINSPLIT_KEYSTORE_PASSWORD", "KINSPLIT_KEY_ALIAS", "KINSPLIT_KEY_PASSWORD"].each {
        if (!System.getenv(it)) throw new GradleException("Missing release signing configuration: " + it)
    }
    android {
        signingConfigs {
            release {
                storeFile file(releaseKey)
                storePassword System.getenv("KINSPLIT_KEYSTORE_PASSWORD")
                keyAlias System.getenv("KINSPLIT_KEY_ALIAS")
                keyPassword System.getenv("KINSPLIT_KEY_PASSWORD")
            }
        }
        buildTypes { release { signingConfig signingConfigs.release } }
    }
} else {
    tasks.configureEach {
        if (name == "validateSigningRelease") {
            doFirst { throw new GradleException("Release signing keys are required. Debug-signed production builds are forbidden.") }
        }
    }
}
`;
  return mod;
});
