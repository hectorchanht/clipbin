import { Box, Flex, ListItem, Text, UnorderedList } from '@chakra-ui/react';
import { Dialog, IconButton } from '@astryxdesign/core';
import { DialogHeader } from '@astryxdesign/core/Dialog';
import { CreditCard, LogIn, Sparkles } from 'lucide-react';
import { useAtom } from 'jotai';
import React from 'react';
import { track } from '../libs/analytics';
import { billingAtom, openPortal, startCheckout } from '../libs/billing';
import { authModalOpenAtom, proDialogOpenAtom } from '../libs/states';
import AstryxScope from './AstryxScope';

/** Clipbin Pro — US$3.99/mo. Basics stay free forever; Pro adds longer, bigger, multi-view share links. */
const ProDialog = () => {
  const [open, setOpen] = useAtom(proDialogOpenAtom);
  const [, setAuthOpen] = useAtom(authModalOpenAtom);
  const [billing] = useAtom(billingAtom);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const isPro = billing.plan === 'pro';

  React.useEffect(() => { if (open) setError(''); }, [open]);

  // T28 (Dawn §E): Astryx isLoading shows the spinner in place and keeps the
  // button aria-disabled until checkout/portal answers; the guard drops repeats.
  const go = async (fn, event) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      track(event);
      const { url } = await fn();
      window.location.assign(url);
    } catch (e) {
      setError(e.message || 'Something went wrong.');
      setBusy(false);
    }
  };

  let action;
  if (isPro) {
    action = billing.manageable ? (
      <IconButton variant='secondary' label='Manage billing' tooltip='Manage billing' icon={<CreditCard size={16} />} onClick={() => go(openPortal, 'pro_portal_opened')} isLoading={busy} />
    ) : null;
  } else if (!billing.available) {
    action = <Text fontSize='sm' color='dimmed' data-testid='pro-unavailable'>Pro checkout opens soon.</Text>;
  } else if (!billing.signedIn) {
    action = <IconButton variant='primary' label='Sign in to upgrade' tooltip='Sign in to upgrade' icon={<LogIn size={16} />} onClick={() => { setOpen(false); setAuthOpen(true); }} />;
  } else {
    action = <IconButton variant='primary' label={`Upgrade — ${billing.price.label}`} tooltip={`Upgrade — ${billing.price.label}`} icon={<Sparkles size={16} />} onClick={() => go(startCheckout, 'pro_checkout_started')} isLoading={busy} />;
  }

  return (
    <AstryxScope style={{ display: 'contents' }}>
      <Dialog isOpen={open} onOpenChange={(o) => { if (!o) setOpen(false); }}>
        <DialogHeader title={isPro ? 'You have Clipbin Pro' : `Clipbin Pro · ${billing.price?.label || 'US$3.99/mo'}`} onOpenChange={(o) => { if (!o) setOpen(false); }} />
        <Box>
          <Text mb={2}>Everything you have today stays free. Pro is for sharing:</Text>
          <UnorderedList spacing={1} fontSize='sm' mb={3}>
            <ListItem>Encrypted links that last up to 30 days (free: 1 day)</ListItem>
            <ListItem>Let a link open up to 100 times before it deletes itself (free: once)</ListItem>
            <ListItem>Share clips up to 1 MB (free: 64 KB)</ListItem>
          </UnorderedList>
          {isPro && billing.currentPeriodEnd && (
            <Text fontSize='xs' color='dimmed' mb={2}>Renews {new Date(billing.currentPeriodEnd).toLocaleDateString()}.</Text>
          )}
          {error && <Text color='red.400' fontSize='sm' mb={2}>{error}</Text>}
          <Flex justify='flex-end'>{action}</Flex>
        </Box>
      </Dialog>
    </AstryxScope>
  );
};

export default ProDialog;
