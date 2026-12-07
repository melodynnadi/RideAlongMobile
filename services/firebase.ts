import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeAuth, getAuth, connectAuthEmulator } from 'firebase/auth';
import { initializeFirestore, getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import Constants from 'expo-constants';

// Local end-to-end testing: point the app at the Firebase emulators on the developer's PC
// (10.0.2.2 is the host machine from the Android emulator). Development builds only, and only
// when EXPO_PUBLIC_USE_FIREBASE_EMULATORS=true; uses the fake project "demo-ridealong" so it
// can never touch real data.
const USE_FIREBASE_EMULATORS = __DEV__ && process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATORS === 'true';
const EMULATOR_HOST = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || '10.0.2.2';

export const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY!,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN!,
  projectId: USE_FIREBASE_EMULATORS ? 'demo-ridealong' : process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID!,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET!,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID!,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID!,
};

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const firebaseAuth = (() => {
  if (Platform.OS === 'web') return getAuth(firebaseApp);
  const { getReactNativePersistence } = require('firebase/auth');
  return initializeAuth(firebaseApp, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
})();

let _firestore: ReturnType<typeof getFirestore>;
try {
  _firestore = initializeFirestore(firebaseApp, { experimentalAutoDetectLongPolling: true });
} catch {
  _firestore = getFirestore(firebaseApp);
}
export const firestore = _firestore;
export const storage = getStorage(firebaseApp);
export const functions = getFunctions(firebaseApp, 'us-central1');

if (USE_FIREBASE_EMULATORS) {
  try {
    connectAuthEmulator(firebaseAuth, `http://${EMULATOR_HOST}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(firestore, EMULATOR_HOST, 8080);
    connectFunctionsEmulator(functions, EMULATOR_HOST, 5001);
    connectStorageEmulator(storage, EMULATOR_HOST, 9199);
    console.warn(`[Config] Using LOCAL Firebase emulators at ${EMULATOR_HOST} (project demo-ridealong)`);
  } catch (e) {
    // Fast refresh re-runs this module; the SDK refuses a second connect, which is fine.
  }
}

// IMPORTANT: The Maps key must be set in .env — restrict it in Google Cloud Console
// to your app's bundle ID so it cannot be abused if extracted from the bundle.
const _mapsKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '';
if (!_mapsKey && !__DEV__) {
  console.error('[Config] EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is not set — map features will not work in production');
} else if (!_mapsKey) {
  console.warn('[Config] EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is not set — add it to .env');
}
export const GOOGLE_MAPS_API_KEY = _mapsKey;

export const getApiBaseUrl = (): string => {
  let base = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3001';

  if (
    base.startsWith('https://') ||
    (base.startsWith('http://') && !base.includes('localhost') && !base.includes('127.0.0.1'))
  ) {
    return base.replace(/\/+$/, '');
  }

  try {
    const url = new URL(base);
    const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (isLocalhost) {
      const hostUri =
        (Constants.expoConfig as any)?.hostUri ||
        (Constants as any)?.manifest?.debuggerHost ||
        '';
      const host = typeof hostUri === 'string' ? hostUri.split(':')[0] : '';
      if (host && /^(\d{1,3}\.){3}\d{1,3}$/.test(host)) {
        url.hostname = host;
        base = url.toString();
      }
    }
  } catch {}

  return base.replace(/\/+$/, '');
};
