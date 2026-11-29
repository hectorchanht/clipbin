/**
 * Clipbin's single palette source (fleet optimization wave step 5,
 * 2026-11-29). Before this file, the same hex values were hand-copied
 * across App.tsx's Chakra theme, the Astryx scope sheet and index.css.
 *
 * The names follow the Dawn Astryx semantic vocabulary (accent /
 * on-accent / surface / border / text roles) so the values here map
 * one-to-one onto @dawn-studio/astryx-theme tokens inside Astryx
 * scopes — see src/theme/astryx-scope.css, which mirrors these values
 * into the Astryx token family for scoped subtrees only. The Dawn
 * theme package stays the fleet's canonical token source; this file
 * is Clipbin's brand layer on top of it (emerald, not Dawn teal —
 * RealUFO/PennyVest brand-into-tokens precedent).
 */
export const tokens = {
  /* §8 accent family — Clipbin emerald (the auth brand colour). */
  accent: "#047857",
  accentHover: "#059669",
  accentActive: "#065f46",
  onAccent: "#ffffff",
  /* Accent as text/icon on the dark ground (emerald-400, ≈8:1). */
  accentTextDark: "#34d399",

  /* Danger family (delete actions). */
  dangerTextDark: "#f87171",
  dangerTextLight: "#dc2626",
  dangerBorderDark: "#7f1d1d",
  dangerSurfaceLight: "#fef2f2",
  dangerBorderLight: "#fecaca",
  dangerHoverLight: "#fee2e2",

  /* Control surfaces (the "holdr" button variants). */
  surfaceDark: "#27272a",
  surfaceDarkHover: "#3f3f46",
  surfaceDarkActive: "#52525b",
  surfaceLight: "#e4e4e7",
  surfaceLightHover: "#d4d4d8",
  surfaceLightActive: "#a1a1aa",

  /* Borders. */
  borderDark: "#3f3f46",
  borderLight: "#d4d4d8",

  /* Cream surface (Dawn Design §5 No Pure White — the exact cream
     @dawn-studio/astryx-theme ships for its light surfaces). Every
     light UI surface in the app sits on this family: page ground,
     Astryx scope surfaces and the Chakra menu list. Foreground whites
     (onAccent text, sponsor-strip labels) are not surfaces and stay. */
  surfaceCreamLight: "#fbf8f1",

  /* Page ground + text. */
  bodyBgDark: "#09090b",
  bodyBgLight: "#fbf8f1",
  textDark: "#f4f4f5",
  textLight: "#18181b",
  textSecondaryDark: "#d4d4d8",
  textSecondaryLight: "#3f3f46",
  textDimmedDark: "#a1a1aa",

  /* Scrollbar (index.css). */
  scrollbarThumb: "#3f3f46",
} as const

export default tokens
