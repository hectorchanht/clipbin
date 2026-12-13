import { atom, useAtom } from 'jotai';
import React from 'react';
import { api, checkBackend } from './apiClient';
import { userAtom } from './states';

/**
 * The caller's plan as the server sees it (GET /api/billing). The server
 * enforces every limit; this only drives what the UI offers.
 */
export const FREE_FALLBACK = {
  plan: 'free',
  available: false,
  signedIn: false,
  price: { label: 'US$3.99/mo' },
  limits: { id: 'free', ttls: ['10m', '1h', '1d'], maxBytes: 64 * 1024, viewLimits: false, maxViews: 1 },
};

export const billingAtom = atom(FREE_FALLBACK);
export const billingVersionAtom = atom(0);

export function useBillingSync() {
  const [user] = useAtom(userAtom);
  const [version] = useAtom(billingVersionAtom);
  const [, setBilling] = useAtom(billingAtom);
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!(await checkBackend())) return;
      try {
        const b = await api('/billing');
        if (!cancelled) setBilling(b);
      } catch {
        if (!cancelled) setBilling(FREE_FALLBACK);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, version, setBilling]);
}

export const startCheckout = () => api('/billing/checkout', { method: 'POST' });
export const openPortal = () => api('/billing/portal', { method: 'POST' });
