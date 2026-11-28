import { Box, Button, IconButton, Input, Modal, ModalBody, ModalCloseButton, ModalContent, ModalHeader, ModalOverlay, Text } from '@chakra-ui/react';
import { useAtom } from 'jotai';
import { MailCheck, Send } from 'lucide-react';
import React from 'react';
import { api, checkBackend } from '../libs/apiClient';
import { useData, validateEmail } from '../libs/fns';
import { authModalOpenAtom, userAtom } from '../libs/states';

/**
 * Redeems a magic-link token from the URL (?magic=token). Runs once on
 * mount; the link itself does nothing until the app POSTs the token, so
 * mail-scanner prefetching can't burn the single-use token.
 */
export function useMagicRedeem() {
  const { updateData, setIsLoading, toast, toastError } = useData();
  const [, setUser] = useAtom(userAtom);

  React.useEffect(() => {
    const url = new URL(window.location.href);
    const token = url.searchParams.get('magic');
    if (!token) return;
    url.searchParams.delete('magic');
    window.history.replaceState({}, '', url.pathname + url.search);

    (async () => {
      setIsLoading((d) => ({ ...d, auth: true }));
      try {
        const { user: u } = await api('/auth/verify', { method: 'POST', body: { token } });
        setUser(u);
        updateData();
        toast({ title: 'Logged in!', description: `Welcome, ${u.email}.`, status: 'success' });
      } catch (e) {
        toastError(e.message || 'This login link is invalid or expired.');
      } finally {
        setIsLoading((d) => ({ ...d, auth: false }));
      }
    })();
    // Runs once on mount; toast/toastError/setUser are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * Passwordless sign-in, opened from the header ⋯ menu: the user enters
 * an email, we send a magic link AND a 6-digit code in one email; they
 * click the link (in any browser) or type the code into this app —
 * the code is the door that reaches the installed home-screen app.
 * No backend (static mirror) → the menu hides the sign-in entry, so
 * this modal never opens there.
 */
function AuthModal() {
  const [open, setOpen] = useAtom(authModalOpenAtom);
  const { isLoading, setIsLoading, toast, toastError, updateData } = useData();
  const [, setUser] = useAtom(userAtom);
  const [email, setEmail] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [linkSentTo, setLinkSentTo] = React.useState(null);
  const [code, setCode] = React.useState('');
  const [verifying, setVerifying] = React.useState(false);
  const [backend, setBackend] = React.useState(null);

  React.useEffect(() => {
    if (open) checkBackend().then(setBackend);
  }, [open ]);

  const close = () => {
    setOpen(false);
    setEmail('');
    setLinkSentTo(null);
    setCode('');
  };

  // The code path: the 6-digit code from the same email, typed into
  // THIS app. This is the door that reaches the installed home-screen
  // app — its cookie jar is isolated from the browser's, so a session
  // created by clicking the link over there never arrives here.
  const verifyCode = async () => {
    const digits = code.trim();
    if (!/^\d{6}$/.test(digits) || !linkSentTo) return;
    setVerifying(true);
    setIsLoading((d) => ({ ...d, auth: true }));
    try {
      const { user: u } = await api('/auth/verify-code', {
        method: 'POST',
        body: { email: linkSentTo, code: digits },
      });
      setUser(u);
      updateData();
      toast({ title: 'Logged in!', description: `Welcome, ${u.email}.`, status: 'success' });
      close();
    } catch (e) {
      toastError(e.message || 'That code was not recognised.');
    } finally {
      setVerifying(false);
      setIsLoading((d) => ({ ...d, auth: false }));
    }
  };

  const sendMagicLink = async () => {
    const addr = email.trim();
    if (!validateEmail(addr)) return;
    setSending(true);
    setIsLoading((d) => ({ ...d, auth: true }));
    try {
      await api('/auth/magic-link', { method: 'POST', body: { email: addr } });
      setLinkSentTo(addr);
      setEmail('');
    } catch (e) {
      toastError(e.message);
    } finally {
      setSending(false);
      setIsLoading((d) => ({ ...d, auth: false }));
    }
  };

  const emailValid = validateEmail(email.trim());

  return (
    <Modal isOpen={open} onClose={close} isCentered>
      <ModalOverlay />
      <ModalContent>
        <ModalHeader>Sign in</ModalHeader>
        <ModalCloseButton />
        <ModalBody pb={6}>
          {backend === false ? (
            <Text fontSize='sm' color='dimmed'>
              Sign-in needs the Clipbin backend — this copy is running in local-only mode.
            </Text>
          ) : linkSentTo ? (
            <Box py={2}>
              <Box textAlign='center'>
                <MailCheck size={32} style={{ margin: '0 auto 8px' }} />
                <Text>
                  We sent a sign-in link and a 6-digit code to <b>{linkSentTo}</b>.
                </Text>
                <Text fontSize='sm' color='dimmed' mt={1}>
                  Click the link within 15 minutes — or enter the code here:
                </Text>
              </Box>
              <Box
                as='form'
                display='flex'
                gap={2}
                mt={3}
                onSubmit={(e) => { e.preventDefault(); verifyCode(); }}
              >
                <Input
                  autoFocus
                  type='text'
                  inputMode='numeric'
                  autoComplete='one-time-code'
                  maxLength={6}
                  placeholder='6-digit code'
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
                <Button
                  type='submit'
                  variant='holdrPrimary'
                  isLoading={verifying || isLoading.auth}
                  isDisabled={!/^\d{6}$/.test(code.trim())}
                  flexShrink={0}
                >
                  Sign in
                </Button>
              </Box>
              <Text fontSize='xs' color='dimmed' mt={2}>
                Added Clipbin to your home screen? Open that app, request a code there, and type
                it in there — the code signs in the app you type it in; the email link only signs
                in your browser.
              </Text>
            </Box>
          ) : (
            <Box
              as='form'
              display='flex'
              gap={2}
              onSubmit={(e) => { e.preventDefault(); if (emailValid) sendMagicLink(); }}
            >
              <Input
                autoFocus
                autoComplete='email'
                type='email'
                placeholder='you@example.com'
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <IconButton
                type='submit'
                aria-label='Send magic link'
                title='Send magic link'
                icon={<Send size={18} />}
                variant='holdrPrimary'
                isLoading={sending || isLoading.auth}
                isDisabled={!emailValid}
                flexShrink={0}
              />
            </Box>
          )}
          {!linkSentTo && backend !== false && (
            <Text fontSize='xs' color='dimmed' mt={2}>
              Passwordless login — we email you a sign-in link and a 6-digit code.
            </Text>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

/** Invisible glue: magic-link redemption + the sign-in modal. */
export default function Auth() {
  useMagicRedeem();
  return <AuthModal />;
}
