import { Box, Container, Flex, Link, Text } from '@chakra-ui/react';
import { IconButton, TextArea } from '@astryxdesign/core';
import { Check, Copy, Eye, Lock } from 'lucide-react';
import React from 'react';
import { track } from '../libs/analytics';
import { parseShareHash } from '../libs/shareCrypto';
import { openShare, shareMeta } from '../libs/shares';
import AstryxScope from './AstryxScope';
import WordmarkLogo from './WordmarkLogo';

/**
 * /s#<id>.<key> — open an encrypted share link. Nothing is fetched or
 * burned until the reader taps "Show": link previews (chat apps) and
 * prefetchers only ever see metadata. Decryption happens here.
 */
const ShareView = () => {
  const parsed = React.useMemo(() => parseShareHash(window.location.hash), []);
  const [meta, setMeta] = React.useState(null);
  const [state, setState] = React.useState(parsed ? 'loading' : 'badlink');
  const [text, setText] = React.useState('');
  const [left, setLeft] = React.useState(null);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (!parsed) return;
    shareMeta(parsed.id)
      .then((m) => { setMeta(m); setState('ready'); })
      .catch(() => setState('gone'));
  }, [parsed]);

  // T28 (Dawn §E): while opening, the button shows a spinner in place and is
  // aria-disabled (Astryx isLoading); the guard drops a second tap.
  const reveal = async () => {
    if (state === 'opening') return;
    setState('opening');
    try {
      const r = await openShare(parsed.id, parsed.key);
      setText(r.text);
      setLeft(r.viewsLeft);
      setState('open');
      track('share_link_opened', { burned: r.viewsLeft === 0 });
    } catch (e) {
      setState(e && e.status === 404 ? 'gone' : 'badkey');
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* user can select manually */ }
  };

  return (
    <Container maxW='container.md' px={3} py={2} minH='100vh'>
      <Flex as='header' align='center' mb={6}><Link href='/'><WordmarkLogo /></Link></Flex>
      <AstryxScope>
        <Box data-testid='share-view' data-state={state}>
          <Flex align='center' gap={2} mb={3}>
            <Lock size={16} />
            <Text fontWeight='600'>Private clip, end-to-end encrypted</Text>
          </Flex>
          {state === 'loading' && <Text color='dimmed'>Checking the link…</Text>}
          {state === 'badlink' && <Text>This link is incomplete — make sure you copied all of it, including the part after “#”.</Text>}
          {state === 'gone' && <Text>This link has expired, was already opened, or never existed.</Text>}
          {state === 'badkey' && <Text>This link&apos;s key doesn&apos;t match — it may have been cut short or changed.</Text>}
          {(state === 'ready' || state === 'opening') && meta && (
            <Box>
              <Text fontSize='sm' color='dimmed' mb={3}>
                Expires {new Date(meta.expiresAt).toLocaleString()}.
                {meta.maxViews ? ` It can be opened ${meta.maxViews - meta.views} more time${meta.maxViews - meta.views === 1 ? '' : 's'}${meta.maxViews - meta.views === 1 ? ' — after you open it, it is deleted.' : '.'}` : ''}
              </Text>
              <IconButton variant='primary' label='Show the clip' tooltip='Show the clip' icon={<Eye size={16} />} onClick={reveal} isLoading={state === 'opening'} />
            </Box>
          )}
          {state === 'open' && (
            <Box>
              <TextArea label='Shared clip' isLabelHidden value={text} isReadOnly width='100%' />
              <Flex mt={2} gap={2} align='center'>
                <IconButton label='Copy' tooltip='Copy' variant='secondary' icon={copied ? <Check size={16} /> : <Copy size={16} />} onClick={copy} /* design-lint: skip T28 — a local clipboard write, instant; no request to wait on */ />
                <Text fontSize='xs' color='dimmed'>
                  {left === 0 ? 'This link is now deleted — copy what you need before leaving.' : left ? `${left} view${left === 1 ? '' : 's'} left.` : ''}
                </Text>
              </Flex>
            </Box>
          )}
          <Text fontSize='xs' color='dimmed' mt={8}>
            Shared with <Link href='/'>Clipbin</Link> — the key lives only in this link, so Clipbin cannot read it.
          </Text>
        </Box>
      </AstryxScope>
    </Container>
  );
};

export default ShareView;
