import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url);
let manifest = readFileSync(path, "utf8");
if (!/<application[^>]*android:usesCleartextTraffic=/.test(manifest)) {
  manifest = manifest.replace(/<application\b/, '<application android:usesCleartextTraffic="true"');
} else {
  manifest = manifest.replace(/(<application\b[^>]*?)android:usesCleartextTraffic="[^"]*"/, '$1android:usesCleartextTraffic="true"');
}
const activities = [...manifest.matchAll(/<activity\b[^>]*>/g)];
const mainActivity = activities.find(match => !match[0].includes("hu.filmtar.nativeplayer.PlayerActivity"));
if (!mainActivity) throw new Error("Capacitor main activity manifest entry was not found.");
const tag = mainActivity[0];
const portraitTag = /android:screenOrientation=/.test(tag)
  ? tag.replace(/android:screenOrientation="[^"]*"/, 'android:screenOrientation="portrait"')
  : tag.replace(/>$/, ' android:screenOrientation="portrait">');
manifest = manifest.replace(tag, portraitTag);
writeFileSync(path, manifest);
console.log("Android manifest configured: cleartext traffic enabled; app activity locked to portrait.");
