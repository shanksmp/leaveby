import { useCallback, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Linking, StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { SITE } from "./setup";
import type { MapNews, MapOrder } from "./map-talk";

const { html } = require("../assets/made/map.json") as { html: string }; // built by scripts/build-map.mjs
export type MapHandle = { order(o: MapOrder): void };

const CREDITS = /^https:\/\/(www\.)?(openfreemap|openmaptiles|openstreetmap)\.org(\/|$)/;
/** The page ships inside the app, so it never needs to go anywhere. A tapped map credit opens in the browser; anything else is refused. */
const mayLoad = (r: { url: string; navigationType: string }) => {
  if (r.navigationType === "click") { if (CREDITS.test(r.url)) void Linking.openURL(r.url); return false; }
  return r.url === SITE || r.url === `${SITE}/` || r.url === "about:blank";
};

/** The website's 3D map. It gets orders and reports taps; everything else on screen is native. */
export default function TrainMap({ ref, start, onNews }: { ref: Ref<MapHandle>; start: { flat: boolean; calm: boolean; padding: { left: number; right: number; top: number; bottom: number } }; onNews(n: MapNews): void }) {
  const view = useRef<WebView<object>>(null), [first] = useState(start), [round, again] = useState(0);
  // JSON is valid JavaScript, apart from two line separators that old engines trip over.
  const order = useCallback((o: MapOrder) => view.current?.injectJavaScript(`window.orders&&window.orders(${JSON.stringify(o).replace(/\u2028|\u2029/g, " ")});true;`), []);
  useImperativeHandle(ref, () => ({ order }), [order]);
  return (
    <WebView<object>
      key={round} ref={view} style={StyleSheet.absoluteFill} source={{ html, baseUrl: SITE }} originWhitelist={["*"]}
      injectedJavaScriptBeforeContentLoaded={`window.START=${JSON.stringify(first)};true;`}
      onMessage={(e) => { try { onNews(JSON.parse(e.nativeEvent.data)); } catch { /* not ours */ } }}
      // iPhones stop a web view that uses too much memory. Start it again rather than show an empty screen.
      onContentProcessDidTerminate={() => again((n) => n + 1)} onRenderProcessGone={() => again((n) => n + 1)}
      // Every address goes through mayLoad: a shorter originWhitelist would hand the rest to other apps instead of refusing them.
      onShouldStartLoadWithRequest={mayLoad} domStorageEnabled={false} thirdPartyCookiesEnabled={false} sharedCookiesEnabled={false} allowFileAccess={false} geolocationEnabled={false} javaScriptCanOpenWindowsAutomatically={false}
      scrollEnabled={false} bounces={false} overScrollMode="never" setSupportMultipleWindows={false} contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false}
      accessibilityLabel="Map of 'L' trains. Use Find a station for the same information as a list." webviewDebuggingEnabled={__DEV__}
    />
  );
}
