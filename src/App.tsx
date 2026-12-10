import { ChakraProvider, Container, extendTheme, Stack } from "@chakra-ui/react";
import * as React from "react";
import Auth from "./Components/Auth";
import ClipboardList from "./Components/ClipboardList";
import ComposeRow from "./Components/ComposeRow";
import { DawnFooter, DawnHeader } from "./Components/DawnChrome";
import HeaderMoreMenu from "./Components/HeaderMoreMenu";
import ImageSection from "./Components/ImageSection";
import PaginationTool from "./Components/PaginationTool";
import PostImage from "./Components/PostImage";
import ProDialog from "./Components/ProDialog";
import ShareView from "./Components/ShareView";
import SponsoredStrip from "./Components/SponsoredStrip";
import WordmarkLogo from "./Components/WordmarkLogo";
import { ColorModeSwitcher } from "./ColorModeSwitcher";
import { useDataLoader, useSettingsSync } from './libs/fns';
import { useAuthSession } from './libs/useAuthSession';
import { useBillingSync } from './libs/billing';
import { useToast } from '@chakra-ui/react';
import { tokens } from './theme/tokens';

/**
 * Holdr-style button variants: bordered icon buttons with hover tooltips
 * (like Holdr's headerBtn), plus an emerald solid primary.
 */
const holdrBtn = (props: any) =>
  props.colorMode === 'dark'
    ? {
        border: `1px solid ${tokens.borderDark}`,
        bg: tokens.surfaceDark,
        color: tokens.textSecondaryDark,
        borderRadius: '0.5rem',
        _hover: { bg: tokens.surfaceDarkHover, _disabled: { bg: tokens.surfaceDark } },
        _active: { bg: tokens.surfaceDarkActive },
      }
    : {
        border: `1px solid ${tokens.borderLight}`,
        bg: tokens.surfaceLight,
        color: tokens.textSecondaryLight,
        borderRadius: '0.5rem',
        _hover: { bg: tokens.surfaceLightHover, _disabled: { bg: tokens.surfaceLight } },
        _active: { bg: tokens.surfaceLightActive },
      };

const holdrDanger = (props: any) =>
  props.colorMode === 'dark'
    ? {
        border: `1px solid ${tokens.dangerBorderDark}`,
        bg: tokens.surfaceDark,
        color: tokens.dangerTextDark,
        borderRadius: '0.5rem',
        _hover: { bg: tokens.surfaceDarkHover, _disabled: { bg: tokens.surfaceDark } },
        _active: { bg: tokens.surfaceDarkActive },
      }
    : {
        border: `1px solid ${tokens.dangerBorderLight}`,
        bg: tokens.dangerSurfaceLight,
        color: tokens.dangerTextLight,
        borderRadius: '0.5rem',
        _hover: { bg: tokens.dangerHoverLight, _disabled: { bg: tokens.dangerSurfaceLight } },
        _active: { bg: tokens.dangerBorderLight },
      };

const holdrPrimary = () => ({
  bg: tokens.accent,
  color: tokens.onAccent,
  borderRadius: '0.5rem',
  _hover: { bg: tokens.accentHover, _disabled: { bg: tokens.accent } },
  _active: { bg: tokens.accentActive },
});

const theme = extendTheme({
  config: { initialColorMode: "dark", useSystemColorMode: true },
  // Secondary text: brighter in dark mode so hints stay readable on zinc-950.
  semanticTokens: {
    colors: {
      dimmed: {
        default: 'dimmed',
        _dark: tokens.textDimmedDark,
      },
    },
  },
  styles: {
    global: (props: any) => ({
      body: {
        bg: props.colorMode === 'dark' ? tokens.bodyBgDark : tokens.bodyBgLight,
        color: props.colorMode === 'dark' ? tokens.textDark : tokens.textLight,
      },
    }),
  },
  components: {
    IconButton: {
      variants: { holdr: holdrBtn, holdrDanger, holdrPrimary },
    },
    Button: {
      variants: { holdr: holdrBtn, holdrDanger, holdrPrimary },
    },
  },
});

// Mounted once inside ChakraProvider: runs the single global data fetch
// and keeps settings in sync (load on login change, auto-save on edit).
const DataLoader = () => {
  useDataLoader();
  useSettingsSync();
  useBillingSync();
  useCheckoutReturn();
  return null;
};

// Back from Stripe Checkout (?pro=success|cancel): say so once, then
// drop the query so a reload doesn't repeat it. The plan itself is read
// from the server (webhook-written), never from this query string.
const useCheckoutReturn = () => {
  const toast = useToast();
  React.useEffect(() => {
    const url = new URL(window.location.href);
    const pro = url.searchParams.get('pro');
    if (!pro) return;
    url.searchParams.delete('pro');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    toast(
      pro === 'success'
        ? { status: 'success', title: 'Welcome to Clipbin Pro', description: 'It can take a few seconds to show up.' }
        : { status: 'info', title: 'Checkout cancelled — nothing was charged.' }
    );
  }, [toast]);
};

/** The standalone encrypted-share viewer at /s. */
export const ShareApp = () => (
  <ChakraProvider theme={theme}>
    <ShareView />
  </ChakraProvider>
);

// Header + footer are the ONE shared Dawn chrome (dawn-chrome.json →
// src/chrome/dawn-chrome.html); the wordmark and controls fill its slots.
const AppHeader = () => (
  <DawnHeader
    brand={<WordmarkLogo />}
    actions={<><ColorModeSwitcher /><HeaderMoreMenu /></>}
  />
);

export const App = () => {
  // Syncs the backend session into state; login/logout (incl. magic-link
  // redirects) automatically refetch data — no polling hacks needed.
  useAuthSession();

  return (
    <ChakraProvider theme={theme}>
      <DataLoader />
      <Container maxW='container.md' px={3} my={1} display={'flex'} flexDirection={'column'} minH={'100vh'}>
        <AppHeader />
        <SponsoredStrip />
        <Auth />
        <ProDialog />

        <Stack spacing={1.5} mt={1} flex={1}>
          <PostImage />
          <ComposeRow />
          <ImageSection />
          <PaginationTool />
          <ClipboardList />
        </Stack>

        <DawnFooter />
      </Container>
    </ChakraProvider>
  );
};
