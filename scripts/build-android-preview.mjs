import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const android = fileURLToPath(new URL('../android/', import.meta.url));
const deliverables = fileURLToPath(new URL('../.tmp/deliverables/', import.meta.url));
const windows = process.platform === 'win32';
const windowsSdk = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || windowsSdk;
const jdk = process.env.SMARTSMASH_JAVA_HOME || process.env.JAVA_HOME;
if (!sdk || !existsSync(join(sdk, 'platforms', 'android-36', 'android.jar'))) {
  throw new Error('Set ANDROID_HOME to an Android SDK with platform 36 and build tools 35.0.0.');
}
if (jdk && !existsSync(join(jdk, 'bin', windows ? 'javac.exe' : 'javac'))) {
  throw new Error('Set JAVA_HOME or SMARTSMASH_JAVA_HOME to a JDK installation (17 or 21), including javac.');
}

const env = { ...process.env, ANDROID_HOME: sdk, ...(jdk && { JAVA_HOME: jdk }) };
const gradle = windows ? process.env.ComSpec || 'cmd.exe' : './gradlew';
const args = windows
  ? ['/d', '/c', 'gradlew.bat', ':app:assembleDebug', '--console=plain']
  : [':app:assembleDebug', '--console=plain'];
const result = spawnSync(gradle, args, { cwd: android, stdio: 'inherit', env });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

mkdirSync(deliverables, { recursive: true });
const apk = join(deliverables, 'SmartSmash-preview.apk');
copyFileSync(join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), apk);
console.log(`Android test APK: ${apk}`);
