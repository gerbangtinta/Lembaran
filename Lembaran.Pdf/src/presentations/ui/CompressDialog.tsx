import { useCallback } from 'react';
import {
  CompressDialog as SharedCompressDialog,
  type CompressChoice,
  type CompressDialogProps,
} from '@lembaran/pdfkit/ui';
import type { CompressOptions } from '@lembaran/pdfkit';
import { compress } from '../../feature/compress';

export type { CompressChoice };

/**
 * The reader's Compress dialog is the shared one; this wrapper only supplies the main-thread
 * compression pass. The hub's Compress tool renders the same component with a worker-backed pass.
 */
export function CompressDialog(props: Omit<CompressDialogProps, 'compressWith'>) {
  const { baked } = props;
  const compressWith = useCallback(
    (options: CompressOptions) => compress(baked, options),
    [baked],
  );
  return <SharedCompressDialog {...props} compressWith={compressWith} />;
}
