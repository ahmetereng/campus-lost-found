import { config } from "./config";

// Google Analytics 4 (gtag.js). Loaded only when a measurement ID is configured.
declare global {
  interface Window {
    dataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function initAnalytics(): void {
  const id = config.gaMeasurementId;
  if (!id || window.gtag) return;

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(script);

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // gtag.js expects the arguments object itself, not an array.
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", id);
}

/** Sends a GA4 event, e.g. track("upload_item", { category: "keys" }). */
export function track(event: string, params: Record<string, string | number> = {}): void {
  window.gtag?.("event", event, params);
}
