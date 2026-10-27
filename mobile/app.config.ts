const production = process.env.EAS_BUILD_PROFILE === "production" || process.env.KINSPLIT_PRODUCTION === "true";
const web = process.env.EXPO_PUBLIC_WEB_URL;
const api = process.env.EXPO_PUBLIC_API_URL;
const nativeTest = process.env.EXPO_PUBLIC_NATIVE_TEST === "true";
if (nativeTest && (production || process.env.KINSPLIT_NATIVE_TEST !== "true" || api !== "http://10.0.2.2:3101" || web !== "http://10.0.2.2:4173")) {
  throw new Error("Native fixture mode is restricted to emulator test builds.");
}
if (production && (![web, api].every(value => value && new URL(value).protocol === "https:" && !new URL(value).username && !new URL(value).password) || process.env.EXPO_PUBLIC_RELEASE_APPROVED !== "true")) {
  throw new Error("Run the release gate and configure HTTPS endpoints before building for Play.");
}
const version = process.env.KINSPLIT_APP_VERSION || "1.0.0";
const versionCode = Number(process.env.KINSPLIT_ANDROID_VERSION_CODE || "1");
if (!/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 2100000000) throw new Error("Invalid Android release version.");
export default {
  expo: {
    name: "KinSplit",
    slug: "kinsplit",
    version,
    icon: "./assets/icon.png",
    scheme: "kinsplit",
    orientation: "portrait",
    userInterfaceStyle: "automatic",
    android: {
      package: "com.sayonaralabs.kinsplit",
      adaptiveIcon: { foregroundImage: "./assets/adaptive-icon.png", backgroundColor: "#137c70" },
      intentFilters: web && web.startsWith("https://") ? [{
        action: "VIEW", autoVerify: true,
        data: [{ scheme: "https", host: new URL(web).hostname, pathPrefix: "/join" }],
        category: ["BROWSABLE", "DEFAULT"]
      }] : [],
      versionCode,
      permissions: [],
      blockedPermissions: ["android.permission.RECORD_AUDIO", "android.permission.READ_CONTACTS", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE", "android.permission.SYSTEM_ALERT_WINDOW"],
      // SECURITY_NOTE: release traffic requires HTTPS. Emulator HTTP is development-only.
      usesCleartextTraffic: false,
      allowBackup: false
    },
    plugins: [
      "./plugins/with-release-signing.cjs",
      "expo-secure-store",
      ["expo-splash-screen", { image: "./assets/splash.png", imageWidth: 180, backgroundColor: "#137c70" }],
      ["expo-build-properties", { android: { targetSdkVersion: 36, compileSdkVersion: 36, minSdkVersion: 24, usesCleartextTraffic: false } }]
    ],
    extra: { publisher: "Sayonara Labs", supportEmail: "msayantan06@gmail.com" }
  }
};
