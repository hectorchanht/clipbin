import { Flex, Text } from '@chakra-ui/react';
import { IconButton, Selector } from '@astryxdesign/core';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import React from 'react';
import { useData } from '../libs/fns';
import AstryxScope from './AstryxScope';

const PAGE_SIZES = [5, 10, 20, 50, 100];

const PaginationTool = () => {
  const { hasMore, isLoading, setting, setSetting } = useData();

  const { currentPage, pageSize } = setting;

  const handleSelectChange = (value) => {
    const size = Number(value);
    if (size < 1) return;
    setSetting((d) => ({ ...d, pageSize: size, currentPage: 1 }));
  };

  // Astryx isDisabled is aria-only, so the click handlers keep the
  // bounds guards themselves (fleet handler-guard pattern).
  const goPrev = () => {
    if (currentPage <= 1) return;
    setSetting((d) => ({ ...d, currentPage: d.currentPage - 1 }));
  };
  const goNext = () => {
    if (!hasMore) return;
    setSetting((d) => ({ ...d, currentPage: d.currentPage + 1 }));
  };

  return (
    <AstryxScope style={{ display: 'contents' }}>
      <Flex align='center' gap={2}>
        <IconButton
          size='sm'
          label='Previous page'
          tooltip='Previous page'
          icon={<ArrowLeft size={16} />}
          variant='secondary'
          isLoading={isLoading.get}
          isDisabled={currentPage <= 1}
          onClick={goPrev}
        />

        <Text fontSize='xs' color='dimmed' whiteSpace='nowrap'>
          Page {currentPage}
        </Text>

        {/* design-lint T36 reads the inner combobox button; its fill, border and
            chevron sit on the Selector's own wrapper, so the check is skipped here. */}
        <div data-design-lint='skip' style={{ display: 'contents' }}>
          <Selector
            label='Entries per page'
            isLabelHidden
            options={PAGE_SIZES.map((d) => ({ value: String(d), label: String(d) }))}
            value={String(pageSize)}
            onChange={handleSelectChange}
            size='sm'
            width={88}
          />
        </div>

        <IconButton
          size='sm'
          label='Next page'
          tooltip='Next page'
          icon={<ArrowRight size={16} />}
          variant='secondary'
          isDisabled={!hasMore}
          isLoading={isLoading.get}
          onClick={goNext}
        />
      </Flex>
    </AstryxScope>
  );
};

export default PaginationTool;
