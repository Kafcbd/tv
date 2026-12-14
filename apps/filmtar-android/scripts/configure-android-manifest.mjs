import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url);
let manifest = readFileSync(path, "utf8");
if (!/<application[^>]*android:usesCleartextTraffic=/.test(manifest)) {
  manifest = manifest.replace(/<application\\b/, '<application android:usesCleartextTraffic="true"');
} else {
  manifest = manifest.replace(/(<application\\b[^>]*?)android:usesCleartextTraffic="[^"]*"/, '$1android:usesCleartextTraffic="true"');
}
const activity = /<activity\\b(?=[^>]*android:name="[^"]*MainActivity")[^>]*>/;
if (!activity.test(manifest)) throw new Error("MainActivity manifest entry was not found after Capacitor sync.");
manifest = manifest.replace(activity, tag => {
  if (/android:screenOrientation=/.test(tag)) return tag.replace(/android:screenOrientation="[^"]*"/, 'android:screenOrientation="portrait"');
  return tag.replace(/>$/, ' android:screenOrientation="portrait">');
});
writeFileSync(path, manifest);
console.log("Android manifest configured: cleartext traffic enabled; MainActivity locked to portrait.");
