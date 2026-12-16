import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

// the manifest and the icons are the install identity: a typo here is an app the browser refuses
// to install, and nothing in the UI can notice
const file = (path: string) => new URL(`../../../public/${path}`, import.meta.url);

interface Icon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface ShareTargetFile {
  name: string;
  accept: string[];
}

interface FileHandler {
  name: string;
  action: string;
  accept: Record<string, string[]>;
}

interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: Icon[];
  file_handlers?: FileHandler[];
  share_target?: {
    action: string;
    method: string;
    enctype: string;
    params: {
      files?: ShareTargetFile[];
    };
  };
}

const manifest = JSON.parse(readFileSync(file('manifest.webmanifest'), 'utf8')) as Manifest;

/** IHDR is always the first chunk: 8 bytes of signature, 4 of length, 4 of type, then W and H. */
function pngSize(path: URL): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(bytes.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('manifest.webmanifest', () => {
  it('carries the fields an install needs', () => {
    expect(manifest.name.length).toBeGreaterThan(0);
    expect(manifest.short_name.length).toBeGreaterThan(0);
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('ships a 192 and a 512 icon, each at the size it claims', () => {
    const declared = manifest.icons.map((icon) => icon.sizes);
    expect(declared).toContain('192x192');
    expect(declared).toContain('512x512');

    for (const icon of manifest.icons) {
      const path = file(icon.src.replace(/^\//, ''));
      expect(existsSync(path), `${icon.src} is missing`).toBe(true);
      if (icon.type !== 'image/png') continue;
      const [width, height] = icon.sizes.split('x').map(Number) as [number, number];
      expect(pngSize(path)).toEqual({ width, height });
    }
  });

  it('offers a maskable icon, so an Android launcher can crop it', () => {
    expect(manifest.icons.some((icon) => icon.purpose?.split(' ').includes('maskable'))).toBe(true);
  });

  it('has an opaque icon for the iOS home screen', () => {
    expect(existsSync(file('apple-touch-icon.png'))).toBe(true);
    expect(pngSize(file('apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
  });

  it('declares a multipart POST share_target for supported document formats', () => {
    expect(manifest.share_target).toBeDefined();
    expect(manifest.share_target?.action).toBe('/share');
    expect(manifest.share_target?.method).toBe('POST');
    expect(manifest.share_target?.enctype).toBe('multipart/form-data');
    const fileParam = manifest.share_target?.params.files?.[0];
    expect(fileParam?.name).toBe('file');
    expect(fileParam?.accept).toContain('.pdf');
    expect(fileParam?.accept).toContain('.docx');
    expect(fileParam?.accept).toContain('.pptx');
    expect(fileParam?.accept).toContain('.xlsx');
    expect(fileParam?.accept).toContain('.csv');
  });

  it('declares file_handlers so the OS can open files with Lembaran', () => {
    expect(manifest.file_handlers?.length).toBeGreaterThanOrEqual(1);
    const handler = manifest.file_handlers?.[0];
    expect(handler?.action).toBe('/');
    // every extension the share target accepts is also one the OS may hand us
    const accepted = Object.values(handler?.accept ?? {}).flat();
    for (const extension of ['.pdf', '.docx', '.pptx', '.xlsx', '.csv', '.tsv']) {
      expect(accepted).toContain(extension);
    }
  });
});
