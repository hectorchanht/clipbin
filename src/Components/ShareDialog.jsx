import { Box, Flex, Text } from '@chakra-ui/react';
import { Dialog, IconButton, NumberInput, SegmentedControl, SegmentedControlItem, Switch, TextInput } from '@astryxdesign/core';
import { DialogHeader } from '@astryxdesign/core/Dialog';
import { Check, Copy, Link2, Lock } from 'lucide-react';
import { useAtom } from 'jotai';
import React from 'react';
import { track } from '../libs/analytics';
import { billingAtom } from '../libs/billing';
import { createShareLink } from '../libs/shares';
import { proDialogOpenAtom } from '../libs/states';
import AstryxScope from './AstryxScope';

const TTL_LABELS = { '10m': '10 min', '1h': '1 hour', '1d': '1 day', '7d': '7 days', '30d': '30 days' };
const ALL_TTLS = Object.keys(TTL_LABELS);

/**
 * Share one clip as an encrypted, expiring link. Encryption happens here,
 * in the browser; the server only ever receives ciphertext. Pro-only
 * options are shown (so free users can see what Pro adds) but locked.
 */
const ShareDialog = ({ text, isOpen, onClose }) => {
  const [billing] = useAtom(billingAtom);
  const [, setProOpen] = useAtom(proDialogOpenAtom);
  const limits = billing.limits;
  const isPro = billing.plan === 'pro';
  const [ttl, setTtl] = React.useState('1h');
  const [burn, setBurn] = React.useState(true);
  const [views, setViews] = React.useState(1);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [link, setLink] = React.useState(null);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (isOpen) {
      setLink(null);
      setError('');
      setCopied(false);
    }
  }, [isOpen]);

  const tooBig = new TextEncoder().encode(text || '').length * 1.4 > limits.maxBytes;

  // T28 (Dawn §E): Astryx isLoading shows the spinner in place and keeps the
  // button aria-disabled until the link is created; the guard drops repeats.
  const handleCreate = async () => {
    if (busy) return;
    if (!limits.ttls.includes(ttl)) {
      setProOpen(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const maxViews = burn ? (isPro ? Math.max(1, Math.min(limits.maxViews, Number(views) || 1)) : 1) : null;
      const res = await createShareLink(text, { ttl, maxViews });
      setLink(res);
      track('share_link_created', { ttl, burn, plan: billing.plan });
    } catch (e) {
      setError(e.message || 'Could not create the link.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy — select the link manually.');
    }
  };

  const close = () => onClose();

  return (
    <AstryxScope style={{ display: 'contents' }}>
      <Dialog isOpen={isOpen} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogHeader title='Share as a private link' onOpenChange={(o) => { if (!o) close(); }} />
        {link ? (
          <Box>
            <Flex gap={2} align='flex-end'>
              <TextInput label='Share link' isLabelHidden value={link.url} isReadOnly containerStyle={{ flex: 1 }} />
              <IconButton
                label='Copy link'
                tooltip='Copy link'
                variant='primary'
                icon={copied ? <Check size={16} /> : <Copy size={16} />}
                onClick={handleCopy} // design-lint: skip T28 — a local clipboard write, instant; no request to wait on
              />
            </Flex>
            <Text fontSize='xs' color='dimmed' mt={2}>
              Expires {new Date(link.expiresAt).toLocaleString()}
              {link.maxViews ? ` or after ${link.maxViews === 1 ? 'the first view' : `${link.maxViews} views`}` : ''}.
              The key is in the part after “#”, which never reaches our server — anyone with the whole link can read it, so send it privately.
            </Text>
          </Box>
        ) : (
          <Box>
            <Flex align='center' gap={2} mb={3}>
              <Lock size={14} />
              <Text fontSize='sm'>Encrypted in your browser. Clipbin only stores scrambled data it cannot read.</Text>
            </Flex>
            <Text fontSize='sm' fontWeight='600' mb={1}>Expires after</Text>
            <SegmentedControl label='Expires after' value={ttl} onChange={setTtl} size='sm'>
              {ALL_TTLS.map((t) => (
                <SegmentedControlItem key={t} value={t} label={limits.ttls.includes(t) ? TTL_LABELS[t] : `${TTL_LABELS[t]} · Pro`} />
              ))}
            </SegmentedControl>
            <Box mt={3}>
              <Switch label='Delete after it is opened' labelPosition='start' labelSpacing='spread' value={burn} onChange={setBurn} />
            </Box>
            {burn && (
              <Box mt={2}>
                {isPro ? (
                  <NumberInput label='Views allowed' value={views} onChange={(v) => setViews(v)} min={1} max={limits.maxViews} />
                ) : (
                  <Text fontSize='xs' color='dimmed'>
                    Free links open once. Pro lets a link open up to 100 times, last 30 days, and hold 1 MB.
                  </Text>
                )}
              </Box>
            )}
            {!limits.ttls.includes(ttl) && (
              <Text fontSize='sm' mt={3} color='orange.400'>{TTL_LABELS[ttl]} links are part of Clipbin Pro ({billing.price?.label || 'US$3.99/mo'}).</Text>
            )}
            {tooBig && (
              <Text fontSize='sm' mt={3} color='red.400'>This clip is too large for a {billing.plan} link (max {Math.round(limits.maxBytes / 1024)} KB).</Text>
            )}
            {error && <Text fontSize='sm' mt={3} color='red.400'>{error}</Text>}
            <Flex justify='flex-end' mt={4}>
              <IconButton
                variant='primary'
                label={limits.ttls.includes(ttl) ? 'Create link' : 'See Pro'}
                tooltip={limits.ttls.includes(ttl) ? 'Create link' : 'See Pro'}
                icon={<Link2 size={16} />}
                onClick={handleCreate}
                isLoading={busy}
                isDisabled={tooBig}
              />
            </Flex>
          </Box>
        )}
      </Dialog>
    </AstryxScope>
  );
};

export default ShareDialog;
