import { describe, expect, it } from 'vitest';
import { OpcPackage, cropToSrcRectXml, inToEmu, inToTwips, parseSrcRectXml } from './index';

describe('Lembaran.Ooxml Direct Binary OPC/ZIP Patcher', () => {
  it('surgically patches one XML part while copying untouched binary media verbatim', async () => {
    const pkg = OpcPackage.create();
    const fakePng = new Uint8Array(64 * 1024);
    for (let i = 0; i < fakePng.length; i += 1) fakePng[i] = (i * 31) & 0xff;

    pkg.setText('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>');
    pkg.setText('customXml/item1.xml', '<custom>preserve-me</custom>');
    pkg.setBytes('word/media/photo.png', fakePng);

    const originalZip = await pkg.save();
    const opened = OpcPackage.open(originalZip);

    // Untouched media metadata & raw compressed slice exist before any read/decompress
    const metaBefore = opened.entryMeta('word/media/photo.png');
    const rawBefore = opened.rawCompressedSlice('word/media/photo.png');
    expect(metaBefore).toBeDefined();
    expect(rawBefore?.byteLength).toBe(fakePng.byteLength);

    // Mutate ONLY word/document.xml
    opened.setText(
      'word/document.xml',
      '<w:document><w:body><w:p><w:r><w:t>Mutated!</w:t></w:r></w:p></w:body></w:document>',
    );
    const patchedZip = await opened.save();

    const reopened = OpcPackage.open(patchedZip);
    expect(await reopened.readText('word/document.xml')).toContain('Mutated!');
    expect(await reopened.readText('customXml/item1.xml')).toBe('<custom>preserve-me</custom>');

    // Assert verbatim preservation of untouched binary media
    const metaAfter = reopened.entryMeta('word/media/photo.png');
    const rawAfter = reopened.rawCompressedSlice('word/media/photo.png');
    expect(metaAfter?.crc32).toBe(metaBefore?.crc32);
    expect(metaAfter?.compressionMethod).toBe(metaBefore?.compressionMethod);
    expect(rawAfter).toEqual(rawBefore);
  });

  it('supports part deletion and addition cleanly', async () => {
    const pkg = OpcPackage.create();
    pkg.setText('a.xml', '<a/>');
    pkg.setText('b.xml', '<b/>');
    const bytes = await pkg.save();

    const opened = OpcPackage.open(bytes);
    opened.deletePart('a.xml');
    opened.setText('c.xml', '<c/>');
    const next = OpcPackage.open(await opened.save());

    expect(next.hasPart('a.xml')).toBe(false);
    expect(next.hasPart('b.xml')).toBe(true);
    expect(await next.readText('c.xml')).toBe('<c/>');
  });

  it('converts OOXML units and <a:srcRect> crop rectangles accurately', () => {
    expect(inToEmu(1)).toBe(914_400);
    expect(inToTwips(1)).toBe(1_440);
    const xml = cropToSrcRectXml({ left: 0.1, top: 0.2, right: 0.05, bottom: 0.15 });
    expect(xml).toBe('<a:srcRect l="10000" t="20000" r="5000" b="15000"/>');
    const parsed = parseSrcRectXml(xml);
    expect(parsed).toEqual({ left: 0.1, top: 0.2, right: 0.05, bottom: 0.15 });
  });
});
