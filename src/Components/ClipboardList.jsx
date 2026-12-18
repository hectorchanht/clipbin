import { Flex, Grid, GridItem, Skeleton, Text } from '@chakra-ui/react';
import { IconButton, TextArea } from '@astryxdesign/core';
import { Check, Copy, Link2, Trash2, X } from 'lucide-react';
import React from 'react';
import { track } from '../libs/analytics';
import useClipboard from '../libs/useClipboard';
import { deleteData, patchData, useData } from '../libs/fns';
import AstryxScope from './AstryxScope';
import ShareDialog from './ShareDialog';
import { checkBackend } from '../libs/apiClient';

const LocalGrid = ({ children, ...rest }) => (
  <Grid
    templateColumns='repeat(6, 1fr)'
    gap={2}
    alignItems={'center'}
    textAlign={'left'}
    mt={1}
    {...rest}
  >
    {children}
  </Grid>
);

const RenderLoadingData = (props) => (
  <LocalGrid {...props}>
    {[...Array(5)].map((_, i) => (
      <React.Fragment key={i}>
        <GridItem colSpan={1}>
          <Skeleton height='40px' width={'60px'} />
        </GridItem>
        <GridItem colSpan={1}>
          <Skeleton height='40px' width={'60px'} />
        </GridItem>
        <GridItem colSpan={4}>
          <Skeleton height='64px' />
        </GridItem>
      </React.Fragment>))}
  </LocalGrid>
);

const formatDate = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
};

const ClipboardRow = ({ entry }) => {
  const [, copyToClipboard] = useClipboard({ updateFrequency: 64 });
  const {
    updateData, data, isLoading, setIsLoading,
    setting, setSetting, userId, toastError, toastSuccess,
  } = useData();
  const [draft, setDraft] = React.useState(entry.val);
  const [saving, setSaving] = React.useState(false);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [backend, setBackend] = React.useState(false);
  React.useEffect(() => { checkBackend().then(setBackend); }, []);

  const isEditing = setting.isEditing;
  const isDirty = draft !== entry.val;

  // T28 (Dawn §E): Astryx isLoading swaps the icon for a spinner in place and
  // sets aria-busy + aria-disabled until the request settles.
  // Astryx isDisabled/isLoading are aria-only, so the handlers keep
  // their own re-entry guards (fleet handler-guard pattern).
  const handleSaveEdit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await patchData({ id: entry.id, val: draft }, userId);
      toastSuccess('Entry updated');
      updateData();
    } catch (e) {
      toastError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    if (saving) return;
    setDraft(entry.val);
  };

  const handleDelete = async () => {
    if (isLoading.delete) return;
    setIsLoading((d) => ({ ...d, delete: true }));
    try {
      await deleteData(entry.id, userId);
      // Don't strand the user on an empty page after deleting its last row.
      if (data.length <= 1 && setting.currentPage > 1) {
        setSetting((d) => ({ ...d, currentPage: d.currentPage - 1 }));
      } else {
        updateData();
      }
    } catch (e) {
      toastError(e.message);
    } finally {
      setIsLoading((d) => ({ ...d, delete: false }));
    }
  };

  return (
    <React.Fragment>
      <GridItem rowSpan={1}>
        <IconButton
          label='Copy to clipboard'
          tooltip='Copy to clipboard'
          icon={<Copy size={16} />}
          size='sm'
          variant='secondary'
          onClick={() => { track('paste_copied'); copyToClipboard(entry.val); }} // design-lint: skip T28 — a local clipboard write, instant; no request to wait on
        />
      </GridItem>
      <GridItem colSpan={1}>
        <IconButton
          label='Delete entry'
          tooltip='Delete entry'
          icon={<Trash2 size={16} />}
          size='sm'
          variant='destructive'
          onClick={handleDelete}
          isLoading={isLoading.delete}
        />
      </GridItem>
      <GridItem colSpan={4}>
        <TextArea
          label='Clipboard entry'
          isLabelHidden
          size='sm'
          value={isEditing ? draft : entry.val}
          isReadOnly={!isEditing}
          onChange={isEditing ? (v) => setDraft(v) : undefined}
          width='100%'
        />
        <Flex align='center' justify='space-between' mt={1}>
          <Text fontSize='xs' color='dimmed'>
            {formatDate(entry.created_at)}
          </Text>
          {backend && (
            <IconButton
              label='Share as a private link'
              tooltip='Share as an encrypted, expiring link'
              icon={<Link2 size={14} />}
              size='sm'
              variant='ghost'
              onClick={() => setShareOpen(true)}
            />
          )}
        </Flex>
        {shareOpen && <ShareDialog text={entry.val} isOpen={shareOpen} onClose={() => setShareOpen(false)} />}
        {isEditing && isDirty && (
          <Flex gap={2} mt={2}>
            <IconButton
              size='sm'
              variant='primary'
              label='Save edit'
              tooltip='Save edit'
              icon={<Check size={16} />}
              isLoading={saving}
              onClick={handleSaveEdit}
            />
            <IconButton
              size='sm'
              variant='secondary'
              label='Cancel edit'
              tooltip='Cancel edit'
              icon={<X size={16} />}
              isDisabled={saving}
              onClick={handleCancelEdit}
            />
          </Flex>
        )}
      </GridItem>
    </React.Fragment>
  );
};

const ClipboardList = () => {
  const { data, isLoading } = useData();

  if (isLoading.get) {
    return <RenderLoadingData />;
  }

  if (data.length === 0) {
    return (
      <Text color='dimmed' mt={8}>
        Nothing here yet — type above and it saves when you tap away, or tap the clipboard icon to save what&apos;s on your clipboard.
      </Text>
    );
  }

  return (
    <AstryxScope style={{ display: 'contents' }}>
      <LocalGrid>
        {data.map((d) => (
          <ClipboardRow key={d.id} entry={d} />
        ))}
      </LocalGrid>
    </AstryxScope>
  );
};

export default ClipboardList;
