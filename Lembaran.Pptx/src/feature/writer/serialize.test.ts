import { describe, expect, it } from 'vitest';
import { serializePptx } from './serialize';
import type { PptxDeck } from './schema';

describe('Lembaran.Pptx native editable OOXML writer', () => {
  it('writes a valid PKZIP PPTX with editable shapes, tables, native vector charts, media, and notes', () => {
    const deck: PptxDeck = {
      title: 'Regional Haze Baseline',
      author: 'Cendekia',
      fontFamily: 'Calibri',
      slides: [
        {
          background: '#0F172A',
          backgroundGradient: { from: '#0F172A', to: '#1E3A8A', angle: 135 },
          notes: 'Welcome everyone to the MAAQR presentation.',
          elements: [
            { type: 'shape', shape: 'roundRect', x: 0.7, y: 0.8, w: 2.6, h: 0.42, fill: '#38BDF8', text: 'KEYNOTE', fontSize: 12 },
            {
              type: 'text',
              x: 0.7,
              y: 1.5,
              w: 11.5,
              h: 2.0,
              paragraphs: [{ text: 'Regional Haze & Ambient PM2.5', fontSize: 40, bold: true, color: '#FFFFFF' }],
            },
          ],
        },
        {
          background: '#F8FAFC',
          elements: [
            {
              type: 'table',
              x: 0.7,
              y: 1.2,
              w: 6.0,
              h: 3.0,
              headers: ['Phase', 'PM2.5', 'PM10'],
              rows: [
                ['Phase 1', '18.2', '34.1'],
                ['Phase 3', '62.1', '154.0'],
              ],
            },
            {
              type: 'chart',
              chartType: 'bar',
              title: 'Peak PM2.5 by Phase',
              unit: ' ug/m3',
              x: 7.0,
              y: 1.2,
              w: 5.6,
              h: 4.5,
              data: [
                { label: 'P1', value: 18.2 },
                { label: 'P3', value: 62.1 },
              ],
            },
            {
              type: 'image',
              x: 0.7,
              y: 4.5,
              w: 4.0,
              h: 2.4,
              dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
            },
          ],
        },
      ],
    };

    const bytes = serializePptx(deck);
    // Valid PKZIP local file header signature
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('ppt/presentation.xml');
    expect(text).toContain('ppt/slides/slide1.xml');
    expect(text).toContain('ppt/slides/slide2.xml');
    expect(text).toContain('ppt/notesSlides/notesSlide1.xml');
    expect(text).toContain('ppt/media/image1.png');
    expect(text).toContain('<a:tbl>');
    expect(text).toContain('Regional Haze &amp; Ambient PM2.5');
    expect(text).toContain('Peak PM2.5 by Phase');
  });
});
