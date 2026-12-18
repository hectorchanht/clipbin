import {
  Box,
  Flex,
  Icon,
  IconButton,
  Menu,
  MenuButton,
  MenuDivider,
  MenuItem,
  MenuList,
  Spinner,
  Text,
} from '@chakra-ui/react';
import { AlertDialog, Dialog, IconButton as AstryxIconButton, Switch, TextInput } from '@astryxdesign/core';
import { DialogHeader } from '@astryxdesign/core/Dialog';
import AstryxScope from './AstryxScope';
import { BadgeCheck, Check, Coffee, Copy, Ellipsis, LogIn, LogOut, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import { useAtom } from 'jotai';
import React from 'react';
import { track } from '../libs/analytics';
import { api, checkBackend } from '../libs/apiClient';
import { useData } from '../libs/fns';
import { getStoredTipKey, isSponsoredHidden, isSupporter, setSponsoredHidden, setStoredTipKey, setSupporter } from '../libs/sponsored';
import { authModalOpenAtom, proDialogOpenAtom, userAtom } from '../libs/states';
import { billingAtom } from '../libs/billing';

// Lucide dropped brand icons — keep the GitHub mark as a tiny inline SVG.
const GithubIcon = (props) => (
  <Icon viewBox='0 0 24 24' {...props}>
    <path
      fill='currentColor'
      d='M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z'
    />
  </Icon>
);

/**
 * The "⋯" menu in the header. Hosts sign in/out (magic link lives here
 * now, not in the main column), edit mode, delete-all, the supporter
 * section (tip-jar key verification + sponsored-strip toggle + ☕ badge),
 * and the GitHub source link — keeping the main column clean.
 */
const HeaderMoreMenu = () => {
  const { data, setData, setting, setSetting, setIsLoading, user, userId, toastError, toastSuccess, updateData } = useData();
  const [, setUser] = useAtom(userAtom);
  const [, setAuthOpen] = useAtom(authModalOpenAtom);
  const [, setProOpen] = useAtom(proDialogOpenAtom);
  const [billing] = useAtom(billingAtom);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  // T28 (Dawn §E): slow actions keep their control in place, disabled, with a
  // spinner where the icon was, until the request settles.
  const [signingOut, setSigningOut] = React.useState(false);
  const [clearing, setClearing] = React.useState(false);
  const [backend, setBackend] = React.useState(null);

  // Supporter section modal state.
  const [sponsoredOpen, setSponsoredOpen] = React.useState(false);
  const [licenseKey, setLicenseKey] = React.useState('');
  const [verifying, setVerifying] = React.useState(false);
  const [verifyError, setVerifyError] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [isVerified, setIsVerified] = React.useState(false);
  const [hideStrip, setHideStrip] = React.useState(false);
  // Supporter badge in the ⋯ menu — one of the two supporter unlocks
  // (the other is the sponsored-strip toggle). Nothing else is gated.
  const [supporter, setSupporterState] = React.useState(() => isSupporter());

  React.useEffect(() => {
    checkBackend().then(setBackend);
  }, []);

  const toggleEdit = () => setSetting((d) => ({ ...d, isEditing: !d.isEditing }));

  const handleLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setIsLoading((d) => ({ ...d, auth: true }));
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch (e) {
      toastError(e.message);
    } finally {
      setUser(null);
      updateData();
      setIsLoading((d) => ({ ...d, auth: false }));
      setSigningOut(false);
    }
  };

  const handleClearData = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      if (userId) {
        await api('/clips', { method: 'DELETE' });
      } else {
        localStorage.setItem('clipbin-data', JSON.stringify([]));
        localStorage.setItem('clipbin-id', JSON.stringify(0));
        localStorage.setItem('clipbin-images', JSON.stringify([]));
        localStorage.setItem('clipbin-images-id', JSON.stringify(0));
      }
      setData([]);
      setSetting((d) => ({ ...d, currentPage: 1 }));
      toastSuccess('All entries deleted');
    } catch (e) {
      toastError(e.message);
    } finally {
      setClearing(false);
      setConfirmOpen(false);
    }
  };

  const openSponsoredModal = () => {
    track('tip_jar_opened', { location: 'supporter_modal' });
    setIsVerified(isSupporter());
    setSupporterState(isSupporter());
    setHideStrip(isSponsoredHidden());
    setLicenseKey(getStoredTipKey()); // pre-fill the stored key, if any
    setVerifyError('');
    setCopied(false);
    setSponsoredOpen(true);
  };

  const handleVerifyTip = async () => {
    const key = licenseKey.trim();
    if (!key) {
      setVerifyError('Enter the license key from your Gumroad receipt email.');
      return;
    }
    setVerifying(true);
    setVerifyError('');
    try {
      const res = await api('/verify-tip', { method: 'POST', body: { licenseKey: key } });
      if (res && res.ok) {
        setSupporter(); // dawn_supporter="1" — the strip stays visible until the user hides it
        setSupporterState(true); // show the ☕ badge in the ⋯ menu
        setStoredTipKey(key); // keep the key for pre-fill + copy/reuse
        setLicenseKey(key);
        setIsVerified(true);
        track('tip_verified', { success: true });
        track('supporter_status_changed', { is_supporter: true });
        toastSuccess("☕ Thanks for tipping — you're a supporter now!");
      } else {
        track('tip_verified', { success: false });
        setVerifyError("That key didn't verify — check the license key in your Gumroad receipt email.");
      }
    } catch (e) {
      track('tip_verified', { success: false });
      setVerifyError(
        e && e.status === 0
          ? 'Could not reach the server. Check your connection and try again.'
          : "That key didn't verify — check the license key in your Gumroad receipt email."
      );
    } finally {
      setVerifying(false);
    }
  };

  // The "Hide sponsored strip" toggle — the only way the hidden flag
  // gets set now. The stored supporter flag and license key are untouched.
  const handleToggleHideStrip = (checked) => {
    setSponsoredHidden(checked);
    setHideStrip(checked);
  };

  const handleCopyKey = async () => {
    const key = licenseKey.trim();
    if (!key) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(key);
      ok = true;
    } catch {
      // Clipboard API unavailable (non-secure context) — fallback.
      try {
        const ta = document.createElement('textarea');
        ta.value = key;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      toastError('Could not copy — select the key manually.');
    }
  };

  return (
    <React.Fragment>
      <Menu>
        <MenuButton
          as={IconButton}
          size='sm'
          aria-label='More options'
          title='More options'
          icon={<Ellipsis size={18} />}
          variant='holdr'
        />
        <MenuList minW='0'>
          {backend !== false && (user?.id ? (
            <MenuItem
              icon={signingOut ? <Spinner size='xs' data-testid='signout-spinner' /> : <LogOut size={16} />}
              onClick={handleLogout}
              closeOnSelect={false}
              isDisabled={signingOut}
              aria-busy={signingOut || undefined}
              aria-label='Sign out'
              title='Sign out'
            >
              <Text fontSize='xs' color='dimmed' noOfLines={1} maxW='180px'>{user.email}</Text>
            </MenuItem>
          ) : (
            <MenuItem icon={<LogIn size={16} />} onClick={() => setAuthOpen(true)} aria-label='Sign in' title='Sign in' />
          ))}
          {backend !== false && <MenuDivider />}
          <MenuItem
            icon={<Pencil size={16} />}
            onClick={toggleEdit}
            closeOnSelect={false}
            aria-label='Edit mode'
            title='Edit mode'
            aria-checked={setting.isEditing}
          >
            {setting.isEditing && <Check size={16} />}
          </MenuItem>
          <MenuItem
            icon={<Trash2 size={16} color='#f87171' />}
            onClick={() => setConfirmOpen(true)}
            isDisabled={data.length < 1}
            aria-label='Delete all entries'
            title='Delete all entries'
          />
          <MenuItem icon={<BadgeCheck size={16} />} onClick={openSponsoredModal} aria-label='Supporter' title='Supporter'>
            {supporter && <Text title='You are a supporter'>☕</Text>}
          </MenuItem>
          {backend !== false && (
            <MenuItem icon={<Sparkles size={16} />} onClick={() => setProOpen(true)} aria-label='Clipbin Pro' title='Clipbin Pro'>
              {billing.plan === 'pro' && <Text fontSize='xs' title='You have Pro'>Pro</Text>}
            </MenuItem>
          )}
          <MenuDivider />
          <MenuItem
            as='a'
            href='https://dawnlimited.gumroad.com/l/clipbin-tip'
            target='_blank'
            rel='noopener'
            icon={<Coffee size={16} />}
            onClick={() => track('tip_jar_opened', { location: 'more_menu' })}
            aria-label='Tip jar'
            title='Tip jar'
          />
          <MenuItem
            as='a'
            href='https://github.com/hectorchanht/clipbin'
            target='_blank'
            rel='noopener noreferrer'
            icon={<GithubIcon boxSize='16px' />}
            aria-label='Source code on GitHub'
            title='Source code on GitHub'
          />
        </MenuList>
      </Menu>

      {/* Delete-all confirmation: Astryx AlertDialog owns the semantics
          (labelled actions, no backdrop dismiss). handleClearData
          closes it in its finally block, as before. */}
      <AstryxScope style={{ display: 'contents' }}>
        <AlertDialog
          isOpen={confirmOpen}
          onOpenChange={(isOpen) => { if (!isOpen) setConfirmOpen(false); }}
          title='Delete all entries?'
          description={`This removes everything ${userId ? 'from your cloud clipboard' : 'stored on this device'}. This can't be undone.`}
          actionLabel='Delete all entries'
          cancelLabel='Cancel'
          onAction={handleClearData}
          isActionLoading={clearing}
        />
      </AstryxScope>

      <AstryxScope style={{ display: 'contents' }}>
        <Dialog isOpen={sponsoredOpen} onOpenChange={(isOpen) => { if (!isOpen) setSponsoredOpen(false); }}>
          <DialogHeader title='Supporter' onOpenChange={(isOpen) => { if (!isOpen) setSponsoredOpen(false); }} />
          <Box>
            {isVerified ? (
              <React.Fragment>
                <Text mb={3} fontWeight='600'>☕ You&apos;re a supporter — thanks for tipping!</Text>
                <Box mb={1}>
                  <Switch
                    label='Hide sponsored strip'
                    labelPosition='start'
                    labelSpacing='spread'
                    value={hideStrip}
                    onChange={handleToggleHideStrip}
                  />
                </Box>
                <Text fontSize='xs' color='dimmed' mb={3}>
                  Supporters can hide the strip anytime.
                </Text>
              </React.Fragment>
            ) : (
              <Text mb={3}>
                Tipped us on Gumroad? Enter the license key from your purchase receipt email to verify your support.
              </Text>
            )}
            <Flex gap={2} align='flex-end'>
              {/* onEnter is the MWG-standard IME-safe Enter hook — it
                  replaces the hand-rolled isComposing/keyCode guard
                  this field used to carry. */}
              <TextInput
                label='Gumroad license key'
                isLabelHidden
                placeholder='Gumroad license key'
                value={licenseKey}
                onChange={(v) => setLicenseKey(v)}
                onEnter={handleVerifyTip}
                isDisabled={verifying}
                autoComplete='off'
                hasSpellCheck={false}
                containerStyle={{ flex: 1 }}
              />
              <AstryxIconButton
                label='Copy license key'
                tooltip='Copy the license key for reuse'
                icon={copied ? <Check size={16} /> : <Copy size={16} />}
                onClick={handleCopyKey} // design-lint: skip T28 — a local clipboard write, instant; no request to wait on
                isDisabled={!licenseKey.trim()}
                variant='secondary'
              />
            </Flex>
            {copied && (
              <Text color='green.400' fontSize='sm' mt={1}>
                Copied
              </Text>
            )}
            {verifyError && (
              <Text color='red.400' fontSize='sm' mt={2}>
                {verifyError}
              </Text>
            )}
          </Box>
          <Flex justify='flex-end' gap={2} mt={4}>
            {isVerified ? (
              <AstryxIconButton
                variant='secondary'
                label='Done'
                tooltip='Done'
                icon={<Check size={16} />}
                onClick={() => setSponsoredOpen(false)}
              />
            ) : (
              <React.Fragment>
                <AstryxIconButton
                  variant='secondary'
                  label='Cancel'
                  tooltip='Cancel'
                  icon={<X size={16} />}
                  onClick={() => setSponsoredOpen(false)}
                />
                <AstryxIconButton
                  variant='primary'
                  label='Verify license key'
                  tooltip='Verify license key'
                  icon={<BadgeCheck size={16} />}
                  onClick={handleVerifyTip}
                  isLoading={verifying}
                  isDisabled={!licenseKey.trim()}
                />
              </React.Fragment>
            )}
          </Flex>
        </Dialog>
      </AstryxScope>
    </React.Fragment>
  );
};

export default HeaderMoreMenu;
