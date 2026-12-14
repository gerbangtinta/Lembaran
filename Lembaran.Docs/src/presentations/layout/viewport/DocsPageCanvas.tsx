import { useEffect, useRef, useState } from 'react';
import { PrimitiveBuffer, PrimKind, createDodSurface, decodeKind, type DodSurface } from '@lembaran/graphics';
import type { DocxPageBox } from '../../../engine';
import type { DocxImageAsset, DocxImages } from '../../../feature/render';

interface Props {
  page: DocxPageBox;
  zoom: number;
  images: DocxImages;
}

interface SurfaceEntry {
  surface: DodSurface;
  slots: Map<string, { slot: number; asset: DocxImageAsset }>;
}

/**
 * The graphics half of a page: page sheet, paragraph shading, table cells/borders and cropped
 * pictures drawn from the engine's flat True-DOD `PrimitiveBuffer` through `@lembaran/graphics`'
 * `createDodSurface`. Every page selects the Canvas 2D tier on purpose: the GPU tiers reserve a
 * 64-layer 1024² texture array per canvas (~256 MB), which a multi-page document of many mounted
 * page canvases would multiply past GPU memory and the browser's context limit. The flat
 * primitive buffer and `renderBufferToCanvas2D` still paint every primitive. Text is a separate
 * locked DOM layer above this canvas.
 */
export function DocsPageCanvas({ page, zoom, images }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<SurfaceEntry | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    let created: DodSurface | null = null;
    void createDodSurface(canvas, { preferBackend: 'canvas2d' })
      .then((surface) => {
        if (!alive) {
          surface.destroy();
          return;
        }
        created = surface;
        surfaceRef.current = { surface, slots: new Map() };
        setReady(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      surfaceRef.current = null;
      created?.destroy();
    };
  }, []);

  useEffect(() => {
    const entry = surfaceRef.current;
    if (!ready || !entry) return;
    const { surface, slots } = entry;
    const dpr = (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1) * Math.max(1, zoom);
    surface.resize(page.widthPx, page.heightPx, dpr);

    // Copy the flat buffer so patching texture layers never mutates the layout's shared primitives.
    const transfer = page.graphics.toTransferable();
    const copy = PrimitiveBuffer.fromBuffer(transfer.buffer, transfer.count, transfer.ids);
    for (let i = 0; i < copy.count; i += 1) {
      const o = i * 16;
      if (decodeKind(copy.u32[o + 11]!) !== PrimKind.Image) continue;
      const id = copy.elementIdAt(i);
      const asset = id ? images.get(id) : undefined;
      if (!id || !asset) continue;
      let slotEntry = slots.get(id);
      if (!slotEntry || slotEntry.asset !== asset) {
        slotEntry = { slot: surface.uploadTexture(id, asset.bitmap), asset };
        slots.set(id, slotEntry);
      }
      copy.u32[o + 11] = (copy.u32[o + 11]! & ~(0xff << 16)) | ((slotEntry.slot & 0xff) << 16);
    }
    surface.render(copy, '#ffffff');
  }, [ready, page, images, zoom]);

  return <canvas ref={canvasRef} className="docs-page-canvas" aria-hidden="true" />;
}
