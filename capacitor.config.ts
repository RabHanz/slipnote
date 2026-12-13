import type { CapacitorConfig } from "@capacitor/cli";
import { brand } from "./lib/brand";

/**
 * The native app is a shell around the hosted app: it loads SLIPNOTE_URL, so
 * every screen and every capability is the web app's, and it ships with every
 * deploy. Native code adds only what the web can't do: FCM/APNs push, the
 * share sheet, deep links and keystore-backed session storage
 * (android/app/src/main/java/app/slipnote/MainActivity.java).
 * native/www is the bundled fallback shown when the server can't be reached.
 */
const url = process.env.SLIPNOTE_URL ?? "https://slipnote.meliura.com";

const config: CapacitorConfig = {
  appId: "app.slipnote",
  appName: brand.name,
  webDir: "native/www",
  backgroundColor: brand.paper,
  server: {
    url: `${url}/overview`,
    errorPath: "index.html",
    allowNavigation: [new URL(url).host],
  },
  android: { allowMixedContent: false },
  plugins: {
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
};

export default config;
