import { ArrowLeft, ArrowRight, Copy, Download, Trash2 } from 'lucide-react';
import {
  Flex,
  Grid,
  GridItem,
  Image,
  Skeleton,
  Text,
} from '@chakra-ui/react';
import { Dialog, IconButton } from '@astryxdesign/core';
import { DialogHeader } from '@astryxdesign/core/Dialog';
import AstryxScope from './AstryxScope';
import { useAtom } from 'jotai';
import React from 'react';
import { useData } from '../libs/fns';
import { copyImageToClipboard, deleteImage } from '../libs/imageStore';
import { imageVersionAtom } from '../libs/states';

const formatDate = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
};

const extOf = (mime) => (mime || 'image/png').split('/')[1] || 'png';

const ImageList = ({ items, loading, page, hasMore, onPrev, onNext }) => {
  const { userId, toastError, toastSuccess, setIsLoading } = useData();
  const [, setImageVersion] = useAtom(imageVersionAtom);
  const [active, setActive] = React.useState(null);
  // Which image action is in flight: null | 'copy' | 'download' | 'delete'.
  // T28 (Dawn §E): the button that started it shows the spinner in place
  // (Astryx isLoading = aria-busy + aria-disabled); the others are disabled.
  const [working, setWorking] = React.useState(null);

  const refresh = React.useCallback(() => setImageVersion((v) => v + 1), [setImageVersion]);

  // Astryx isDisabled/isLoading are aria-only — handlers guard re-entry.
  const handleDelete = async (rec) => {
    if (working) return;
    setWorking('delete');
    setIsLoading((d) => ({ ...d, delete: true }));
    try {
      await deleteImage(rec, userId);
      setActive(null);
      toastSuccess('Image deleted');
      refresh();
    } catch (e) {
      toastError(e.message);
    } finally {
      setWorking(null);
      setIsLoading((d) => ({ ...d, delete: false }));
    }
  };

  const handleCopy = async (rec) => {
    if (working) return;
    setWorking('copy');
    try {
      await copyImageToClipboard(rec.url, rec.mime);
      toastSuccess('Image copied to clipboard');
    } catch (e) {
      toastError(e.message);
    } finally {
      setWorking(null);
    }
  };

  const handleDownload = async (rec) => {
    if (working) return;
    setWorking('download');
    try {
      const res = await fetch(rec.url);
      if (!res.ok) {
        throw new Error('Could not fetch the image.');
      }
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `clipbin-${rec.id}.${extOf(rec.mime)}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      toastError(e.message);
    } finally {
      setWorking(null);
    }
  };

  if (loading) {
    return (
      <Grid templateColumns='repeat(3, 1fr)' gap={2} mt={1}>
        {[...Array(6)].map((_, i) => (
          <Skeleton key={i} height='96px' borderRadius='md' />
        ))}
      </Grid>
    );
  }

  if (items.length === 0) {
    return (
      <Text color='dimmed' mt={1} fontSize='sm'>
        No images yet — paste or upload one above.
      </Text>
    );
  }

  return (
    <AstryxScope style={{ display: 'contents' }}>
      <Grid templateColumns='repeat(3, 1fr)' gap={2} mt={1}>
        {items.map((r) => (
          <GridItem key={r.id}>
            <Image
              src={r.url}
              alt=''
              borderRadius='md'
              objectFit='cover'
              h='96px'
              w='100%'
              cursor='pointer'
              loading='lazy'
              onClick={() => setActive(r)}
            />
          </GridItem>
        ))}
      </Grid>

      <Flex justify='space-between' align='center' mt={1}>
        <IconButton
          size='sm'
          variant='secondary'
          label='Previous page'
          tooltip='Previous page'
          icon={<ArrowLeft size={16} />}
          onClick={() => { if (page > 1) onPrev(); }}
          isDisabled={page <= 1}
        />
        <Text fontSize='xs' color='dimmed'>
          Page {page}
        </Text>
        <IconButton
          size='sm'
          variant='secondary'
          label='Next page'
          tooltip='Next page'
          icon={<ArrowRight size={16} />}
          onClick={() => { if (hasMore) onNext(); }}
          isDisabled={!hasMore}
        />
      </Flex>

      {/* Lightbox: Astryx Dialog (its header carries the close button
          the Chakra modal drew separately). */}
      <Dialog
        isOpen={!!active}
        onOpenChange={(isOpen) => { if (!isOpen) setActive(null); }}
        width={720}
      >
        <DialogHeader title='Image details' onOpenChange={(isOpen) => { if (!isOpen) setActive(null); }} />
        <div>
          {active && <Image src={active.url} alt='' maxH='70vh' mx='auto' borderRadius='md' />}
          <Flex gap={2} mt={4} justify='center'>
            <IconButton
              label='Copy image'
              tooltip='Copy image'
              icon={<Copy size={16} />}
              variant='secondary'
              onClick={() => handleCopy(active)}
              isLoading={working === 'copy'}
              isDisabled={!!working && working !== 'copy'}
            />
            <IconButton
              label='Download image'
              tooltip='Download image'
              icon={<Download size={16} />}
              variant='secondary'
              onClick={() => handleDownload(active)}
              isLoading={working === 'download'}
              isDisabled={!!working && working !== 'download'}
            />
            <IconButton
              label='Delete image'
              tooltip='Delete image'
              icon={<Trash2 size={16} />}
              variant='destructive'
              onClick={() => handleDelete(active)}
              isLoading={working === 'delete'}
              isDisabled={!!working && working !== 'delete'}
            />
          </Flex>
          <Text fontSize='xs' color='dimmed' mt={2} textAlign='center'>
            {active?.mime}
            {active?.width ? ` · ${active.width}×${active.height}` : ''}
            {' · '}
            {formatDate(active?.created_at)}
          </Text>
        </div>
      </Dialog>
    </AstryxScope>
  );
};

export default ImageList;
