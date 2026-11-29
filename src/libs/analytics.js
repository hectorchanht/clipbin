/**
 * PostHog product analytics for Clipbin.
 *
 * All events land in the ONE shared dawn-studio PostHog project, so every
 * event must carry the super property { app: 'clipbin' } — registered once
 * right after init below.
 *
 * Browser-only: this module must never run under SSR (this app is
 * client-only, but the guards below make that explicit).
 *
 * Key/host resolution: REACT_APP_POSTHOG_KEY / REACT_APP_POSTHOG_HOST first,
 * falling back to the shared public project credentials.
 *
 * PRIVACY: never pass paste contents, emails, names, license keys, tokens,
 * or any other PII/secrets as event names or properties.
 *
 * posthog-js is loaded with a dynamic import (React 19 / Vite wave,
 * 2026-11-29): it is one of the heaviest modules in the bundle and is
 * never needed for first paint, so it ships as a separate async chunk.
 * Events fired before the chunk lands are dropped — the same contract
 * as the old no-op-until-init, just with a slightly longer runway.
 */

// Public client key for the shared dawn-studio PostHog project — safe to
// embed in the frontend bundle.
const DEFAULT_KEY = 'phc_Dn2EebGR8eVrLKfQwArtfwxE4cUKQq2NPhwMRph4LqUf';
const DEFAULT_HOST = 'https://us.i.posthog.com';

const FIRST_OPEN_KEY = 'clipbin_posthog_first_open';

let posthog = null;
let initStarted = false;

const trackFirstOpen = () => {
  try {
    if (window.localStorage.getItem(FIRST_OPEN_KEY)) return;
    window.localStorage.setItem(FIRST_OPEN_KEY, '1');
    const url = new URL(window.location.href);
    track('app_first_open', {
      referrer: document.referrer || undefined,
      utm_source: url.searchParams.get('utm_source') || undefined,
      locale: navigator.language || undefined,
    });
  } catch {
    /* analytics must never break the app */
  }
};

/** Call once at app startup (browser only). Safe to call twice. */
export const initAnalytics = () => {
  if (initStarted || typeof window === 'undefined') return;
  const key = import.meta.env.REACT_APP_POSTHOG_KEY || DEFAULT_KEY;
  const host = import.meta.env.REACT_APP_POSTHOG_HOST || DEFAULT_HOST;
  if (!key) return;
  initStarted = true;
  import('posthog-js')
    .then((mod) => {
      posthog = mod.default;
      posthog.init(key, {
        api_host: host,
        autocapture: false,
        capture_pageview: true,
        capture_pageleave: true,
        disable_session_recording: true, // session replay OFF (privacy + cost)
      });
      // Super property so the shared-project data stays queryable per app.
      posthog.register({ app: 'clipbin' });
      trackFirstOpen();
    })
    .catch(() => {
      /* analytics must never break the app */
    });
};

/**
 * Capture a custom event. No-op until initAnalytics() has loaded PostHog.
 * NEVER pass paste contents, emails, keys, or other PII in props.
 */
export const track = (event, props) => {
  if (!posthog || typeof window === 'undefined') return;
  try {
    posthog.capture(event, props);
  } catch {
    /* analytics must never break the app */
  }
};

const analytics = { initAnalytics, track };
export default analytics;
