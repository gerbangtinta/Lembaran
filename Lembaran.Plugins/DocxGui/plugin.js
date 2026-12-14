/**
 * Lembaran DocxGui — modular DOCX Reader (default) + minimal Edit GUI plugin.
 *
 * Host-agnostic: it speaks only Lembaran's `postMessage` contract (`../contract/lembaran-contract.js`)
 * and styles itself only through `--lem-*` design tokens. It works without DocxWriter (read-only);
 * when the host says `canWrite: true` (DocxWriter engine installed), Edit mode unlocks and Save emits
 * `plugin:save-doc` with the updated DocxDocument for the host to serialise.
 */
import { CONTRACT, attachPluginChannel, pluginSource } from '../contract/lembaran-contract.js';

const CONTRACT_VERSION = 2;
const REPLY_SOURCE = pluginSource('docx-gui');

const el = {
  name: document.getElementById('dg-name'),
  modeRead: document.getElementById('dg-mode-read'),
  modeEdit: document.getElementById('dg-mode-edit'),
  editTools: document.getElementById('dg-edit-tools'),
  imgTools: document.getElementById('dg-img-tools'),
  imgWidth: document.getElementById('dg-img-width'),
  imgRemove: document.getElementById('dg-img-remove'),
  addImg: document.getElementById('dg-add-img'),
  assetPick: document.getElementById('dg-asset-pick'),
  save: document.getElementById('dg-save'),
  status: document.getElementById('dg-status'),
  pagePrev: document.getElementById('dg-page-prev'),
  pageVal: document.getElementById('dg-page-val'),
  pageNext: document.getElementById('dg-page-next'),
  zoomOut: document.getElementById('dg-zoom-out'),
  zoomIn: document.getElementById('dg-zoom-in'),
  zoomVal: document.getElementById('dg-zoom-val'),
  stage: document.getElementById('dg-stage'),
  page: document.getElementById('dg-page'),
};

let docState = null; // { title, subtitle, blocks, layout? }
let editMode = false;
let canWrite = false;
let zoom = 1;
let currentPageIdx = 0;
let totalPages = 0;
let activeBlockIndex = -1;
let selectedImageIndex = -1;
let hostAssets = [];
const objectUrls = [];

function setStatus(msg) {
  el.status.textContent = msg || '';
}

async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  void writer.write(data);
  void writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

/** Minimal ZIP reader (stored + deflate-raw) for OOXML `.docx` bytes. */
async function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid .docx archive.');

  const cdOffset = view.getUint32(eocd + 16, true);
  const total = view.getUint16(eocd + 10, true);
  const decoder = new TextDecoder();
  const files = new Map();

  let ptr = cdOffset;
  for (let i = 0; i < total; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const slice = bytes.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? new Uint8Array(slice) : method === 8 ? await inflateRaw(slice) : new Uint8Array(0);
    files.set(name, data);
  }
  return files;
}

function getElementsByLocal(parent, local) {
  const out = [];
  for (const child of parent.children) {
    if (child.localName === local) out.push(child);
  }
  return out;
}

function firstByLocal(parent, local) {
  for (const elNode of parent.getElementsByTagName('*')) {
    if (elNode.localName === local) return elNode;
  }
  return null;
}

function textOf(node) {
  let out = '';
  for (const t of node.getElementsByTagName('*')) {
    if (t.localName === 't' && t.textContent) out += t.textContent;
  }
  return out;
}

async function parseDocxBytes(bytes, fallbackTitle) {
  const files = await readZipEntries(bytes);
  const decoder = new TextDecoder();
  const docXmlBytes = files.get('word/document.xml');
  if (!docXmlBytes) throw new Error('word/document.xml not found.');

  const parser = new DOMParser();
  const docDom = parser.parseFromString(decoder.decode(docXmlBytes), 'application/xml');

  const relsMap = new Map();
  const relsBytes = files.get('word/_rels/document.xml.rels');
  if (relsBytes) {
    const relsDom = parser.parseFromString(decoder.decode(relsBytes), 'application/xml');
    for (const rel of relsDom.getElementsByTagName('Relationship')) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target) relsMap.set(id, target.startsWith('/') ? target.slice(1) : `word/${target}`);
    }
  }

  const body = firstByLocal(docDom, 'body');
  const blocks = [];
  let title = fallbackTitle.replace(/\.docx$/i, '');
  let subtitle;
  let titleSet = false;

  if (body) {
    for (const child of body.children) {
      if (child.localName === 'p') {
        const blip = firstByLocal(child, 'blip');
        const pPr = firstByLocal(child, 'pPr');
        const jc = pPr ? firstByLocal(pPr, 'jc') : null;
        const alignAttr = jc?.getAttribute('w:val') || jc?.getAttribute('val');
        const align =
          alignAttr === 'center' || alignAttr === 'right' || alignAttr === 'both' || alignAttr === 'left'
            ? alignAttr
            : undefined;

        if (blip) {
          const rId = blip.getAttribute('r:embed') || blip.getAttribute('embed');
          const mediaPath = rId ? relsMap.get(rId) : null;
          const pngBytes = mediaPath ? files.get(mediaPath) : null;
          const extent = firstByLocal(child, 'extent');
          const cx = Number(extent?.getAttribute('cx') || 0);
          const cy = Number(extent?.getAttribute('cy') || 0);
          const widthPx = cx > 0 ? Math.round(cx / 9525) : 480;
          const heightPx = cy > 0 ? Math.round(cy / 9525) : 320;
          if (pngBytes) {
            blocks.push({
              kind: 'image',
              pngBytes,
              widthPx,
              heightPx,
              align: align === 'left' || align === 'right' ? align : 'center',
              caption: '',
            });
            continue;
          }
        }

        const rawText = textOf(child);
        if (!rawText.trim()) continue;

        const pStyle = pPr ? firstByLocal(pPr, 'pStyle') : null;
        const styleVal = (pStyle?.getAttribute('w:val') || pStyle?.getAttribute('val') || '').toLowerCase();
        const szNode = firstByLocal(child, 'sz');
        const halfPt = Number(szNode?.getAttribute('w:val') || szNode?.getAttribute('val') || 0);
        const isBold = Boolean(firstByLocal(child, 'b'));
        const isItalic = Boolean(firstByLocal(child, 'i'));

        if (!titleSet && (styleVal === 'title' || halfPt >= 34)) {
          title = rawText.trim();
          titleSet = true;
          continue;
        }
        if (titleSet && blocks.length === 0 && !subtitle && (styleVal === 'subtitle' || (isItalic && align === 'center'))) {
          subtitle = rawText.trim();
          continue;
        }

        if (blocks.length > 0 && blocks[blocks.length - 1].kind === 'image' && isItalic && !blocks[blocks.length - 1].caption) {
          blocks[blocks.length - 1].caption = rawText.trim();
          continue;
        }

        if (styleVal.startsWith('heading') || (isBold && halfPt >= 21 && rawText.length < 140)) {
          const level = styleVal.includes('2') || (halfPt > 0 && halfPt <= 23) ? 2 : styleVal.includes('3') ? 3 : 1;
          blocks.push({ kind: 'heading', level, text: rawText.trim(), align });
        } else if (rawText.startsWith('•  ') || firstByLocal(child, 'ind')) {
          blocks.push({ kind: 'bullet', text: rawText.replace(/^•\s+/, '').trim(), align });
        } else {
          blocks.push({ kind: 'paragraph', text: rawText, align, italic: isItalic, bold: isBold });
        }
      } else if (child.localName === 'tbl') {
        const trs = getElementsByLocal(child, 'tr');
        if (trs.length > 0) {
          const toRow = (tr) => getElementsByLocal(tr, 'tc').map((tc) => textOf(tc).trim());
          const head = toRow(trs[0]);
          const rows = trs.slice(1).map(toRow);
          blocks.push({ kind: 'table', head, rows });
        }
      }
    }
  }

  return { title, subtitle, blocks, layout: { style: 'standard-submission', pageNumbers: true, marginsIn: 1 } };
}

function revokeAllUrls() {
  while (objectUrls.length) URL.revokeObjectURL(objectUrls.pop());
}

function render() {
  revokeAllUrls();
  el.modeRead.classList.toggle('is-active', !editMode);
  el.modeEdit.classList.toggle('is-active', editMode);
  el.modeEdit.disabled = !canWrite || !docState;
  el.modeEdit.title = canWrite ? 'Toggle minimal Edit mode' : 'DocxWriter plugin is not installed — read-only mode';
  el.editTools.hidden = !editMode;
  el.imgTools.hidden = !(editMode && selectedImageIndex >= 0);

  if (selectedImageIndex >= 0 && docState?.blocks[selectedImageIndex]?.kind === 'image') {
    el.imgWidth.value = String(Math.min(620, Math.max(120, docState.blocks[selectedImageIndex].widthPx)));
  }

  el.page.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
  el.zoomVal.textContent = `${Math.round(zoom * 100)}%`;

  if (!docState) {
    el.page.innerHTML = '<p class="dg-empty">Waiting for document…</p>';
    return;
  }

  const frag = document.createDocumentFragment();

  const hTitle = document.createElement('h1');
  hTitle.className = 'dg-title';
  hTitle.textContent = docState.title;
  if (editMode) {
    hTitle.contentEditable = 'true';
    hTitle.addEventListener('input', () => {
      docState.title = hTitle.textContent ?? '';
    });
  }
  frag.appendChild(hTitle);

  if (docState.subtitle || editMode) {
    const pSub = document.createElement('p');
    pSub.className = 'dg-subtitle';
    pSub.textContent = docState.subtitle ?? '';
    if (editMode) {
      pSub.contentEditable = 'true';
      pSub.addEventListener('input', () => {
        docState.subtitle = pSub.textContent ?? '';
      });
    }
    frag.appendChild(pSub);
  }

  docState.blocks.forEach((block, idx) => {
    if (block.kind === 'heading') {
      const node = document.createElement(`h${block.level === 1 ? 2 : block.level === 2 ? 3 : 4}`);
      node.className = `dg-h${block.level}`;
      node.textContent = block.text;
      if (block.align) node.style.textAlign = block.align === 'both' ? 'justify' : block.align;
      if (editMode) {
        node.contentEditable = 'true';
        node.addEventListener('focus', () => {
          activeBlockIndex = idx;
          selectedImageIndex = -1;
          el.imgTools.hidden = true;
        });
        node.addEventListener('input', () => {
          block.text = node.textContent ?? '';
        });
      }
      frag.appendChild(node);
    } else if (block.kind === 'paragraph') {
      const node = document.createElement('p');
      node.className = 'dg-p';
      node.textContent = block.text;
      if (block.align) node.style.textAlign = block.align === 'both' ? 'justify' : block.align;
      if (block.italic) node.style.fontStyle = 'italic';
      if (block.bold) node.style.fontWeight = '700';
      if (editMode) {
        node.contentEditable = 'true';
        node.addEventListener('focus', () => {
          activeBlockIndex = idx;
          selectedImageIndex = -1;
          el.imgTools.hidden = true;
        });
        node.addEventListener('input', () => {
          block.text = node.textContent ?? '';
        });
      }
      frag.appendChild(node);
    } else if (block.kind === 'bullet') {
      const node = document.createElement('div');
      node.className = 'dg-bullet';
      node.textContent = block.text;
      if (block.align) node.style.textAlign = block.align === 'both' ? 'justify' : block.align;
      if (editMode) {
        node.contentEditable = 'true';
        node.addEventListener('focus', () => {
          activeBlockIndex = idx;
          selectedImageIndex = -1;
          el.imgTools.hidden = true;
        });
        node.addEventListener('input', () => {
          block.text = node.textContent ?? '';
        });
      }
      frag.appendChild(node);
    } else if (block.kind === 'table') {
      const table = document.createElement('table');
      table.className = 'dg-table';
      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      for (const h of block.head) {
        const th = document.createElement('th');
        th.textContent = h;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      block.rows.forEach((row) => {
        const tr = document.createElement('tr');
        row.forEach((cell, cIdx) => {
          const td = document.createElement('td');
          td.textContent = cell;
          if (editMode) {
            td.contentEditable = 'true';
            td.addEventListener('input', () => {
              row[cIdx] = td.textContent ?? '';
            });
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      frag.appendChild(table);
    } else if (block.kind === 'image') {
      const fig = document.createElement('figure');
      fig.className = `dg-figure${editMode && selectedImageIndex === idx ? ' is-selected' : ''}`;
      fig.dataset.align = block.align || 'center';
      const url = URL.createObjectURL(new Blob([block.pngBytes], { type: 'image/png' }));
      objectUrls.push(url);
      const img = document.createElement('img');
      img.src = url;
      img.style.width = `${block.widthPx}px`;
      img.alt = block.caption || 'Document figure';
      if (editMode) {
        img.addEventListener('click', () => {
          selectedImageIndex = idx;
          activeBlockIndex = idx;
          render();
        });
      }
      fig.appendChild(img);

      if (block.caption || editMode) {
        const cap = document.createElement('figcaption');
        cap.className = 'dg-caption';
        cap.style.textAlign = block.align || 'center';
        cap.textContent = block.caption || '';
        if (editMode) {
          cap.contentEditable = 'true';
          cap.addEventListener('focus', () => {
            activeBlockIndex = idx;
            selectedImageIndex = idx;
          });
          cap.addEventListener('input', () => {
            block.caption = cap.textContent ?? '';
          });
        }
        fig.appendChild(cap);
      }
      frag.appendChild(fig);
    }
  });

  el.page.innerHTML = '';
  if (!editMode) {
    // Paginated Reader mode: split rendered nodes into discrete US-Letter .dg-sheet pages
    const MAX_SHEET_BODY_PX = 900;
    const sheetsWrap = document.createElement('div');
    sheetsWrap.className = 'dg-sheets';
    el.page.className = 'dg-sheets';
    el.page.style.transform = zoom === 1 ? '' : `scale(${zoom})`;

    const children = Array.from(frag.children);
    const sheets = [];
    const makeSheet = () => {
      const sec = document.createElement('section');
      sec.className = 'dg-sheet';
      const body = document.createElement('div');
      body.className = 'dg-sheet-body';
      sec.appendChild(body);
      el.page.appendChild(sec);
      sheets.push({ sec, body });
      return { sec, body };
    };

    let current = makeSheet();
    for (const node of children) {
      current.body.appendChild(node);
      if (current.body.children.length > 1 && current.body.scrollHeight > MAX_SHEET_BODY_PX) {
        current.body.removeChild(node);
        current = makeSheet();
        current.body.appendChild(node);
      }
    }

    totalPages = sheets.length;
    currentPageIdx = Math.min(currentPageIdx, Math.max(0, totalPages - 1));
    sheets.forEach(({ sec }, idx) => {
      const foot = document.createElement('footer');
      foot.className = 'dg-sheet-footer';
      foot.textContent = `Page ${idx + 1} of ${totalPages}`;
      sec.appendChild(foot);
    });
    updatePageControls();
    return;
  }

  el.page.className = 'dg-page';
  el.page.appendChild(frag);
  totalPages = 1;
  currentPageIdx = 0;
  updatePageControls();
}

function updatePageControls() {
  el.pageVal.textContent = totalPages === 0 ? '0 / 0' : `${currentPageIdx + 1} / ${totalPages}`;
  el.pagePrev.disabled = editMode || totalPages === 0 || currentPageIdx <= 0;
  el.pageNext.disabled = editMode || totalPages === 0 || currentPageIdx >= totalPages - 1;
}

function goToSheet(index) {
  const sheets = el.page.querySelectorAll('.dg-sheet');
  const clamped = Math.max(0, Math.min(index, sheets.length - 1));
  if (!sheets[clamped]) return;
  currentPageIdx = clamped;
  sheets[clamped].scrollIntoView({ block: 'start', behavior: 'smooth' });
  updatePageControls();
}

async function fileToPngData(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { pngBytes: bytes, widthPx: bitmap.width, heightPx: bitmap.height };
}

function insertImageBlock(imgData, caption = '') {
  if (!docState) return;
  const maxW = 540;
  const ratio = imgData.widthPx > maxW ? maxW / imgData.widthPx : 1;
  const block = {
    kind: 'image',
    pngBytes: imgData.pngBytes,
    widthPx: Math.round(imgData.widthPx * ratio),
    heightPx: Math.round(imgData.heightPx * ratio),
    align: 'center',
    caption,
  };
  const at = activeBlockIndex >= 0 ? activeBlockIndex + 1 : docState.blocks.length;
  docState.blocks.splice(at, 0, block);
  selectedImageIndex = at;
  activeBlockIndex = at;
  render();
}

el.modeRead.addEventListener('click', () => {
  editMode = false;
  selectedImageIndex = -1;
  render();
});

el.modeEdit.addEventListener('click', () => {
  if (!canWrite || !docState) return;
  editMode = true;
  render();
});

document.querySelectorAll('[data-align]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!docState || activeBlockIndex < 0) return;
    const target = docState.blocks[activeBlockIndex];
    if (!target || target.kind === 'table') return;
    const align = btn.getAttribute('data-align');
    if (target.kind === 'image') {
      target.align = align === 'both' ? 'center' : align;
    } else {
      target.align = align;
    }
    render();
  });
});

document.querySelectorAll('[data-size]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!docState || selectedImageIndex < 0) return;
    const b = docState.blocks[selectedImageIndex];
    if (!b || b.kind !== 'image') return;
    const pct = Number(btn.getAttribute('data-size'));
    const nextW = Math.round(620 * pct);
    const aspect = b.heightPx / Math.max(1, b.widthPx);
    b.widthPx = nextW;
    b.heightPx = Math.round(nextW * aspect);
    render();
  });
});

el.imgWidth.addEventListener('input', () => {
  if (!docState || selectedImageIndex < 0) return;
  const b = docState.blocks[selectedImageIndex];
  if (!b || b.kind !== 'image') return;
  const nextW = Number(el.imgWidth.value);
  const aspect = b.heightPx / Math.max(1, b.widthPx);
  b.widthPx = nextW;
  b.heightPx = Math.round(nextW * aspect);
  const img = el.page.querySelector('.dg-figure.is-selected img');
  if (img) img.style.width = `${nextW}px`;
});

el.imgRemove.addEventListener('click', () => {
  if (!docState || selectedImageIndex < 0) return;
  docState.blocks.splice(selectedImageIndex, 1);
  selectedImageIndex = -1;
  activeBlockIndex = -1;
  render();
});

el.addImg.addEventListener('change', async () => {
  const file = el.addImg.files?.[0];
  el.addImg.value = '';
  if (!file) return;
  const imgData = await fileToPngData(file);
  insertImageBlock(imgData, file.name.replace(/\.[^.]+$/, ''));
});

el.assetPick.addEventListener('change', () => {
  const idx = Number(el.assetPick.value);
  el.assetPick.value = '';
  const asset = hostAssets[idx];
  if (!asset) return;
  insertImageBlock(
    {
      pngBytes: new Uint8Array(asset.pngBytes),
      widthPx: asset.widthPx || 480,
      heightPx: asset.heightPx || 320,
    },
    asset.label || asset.name || '',
  );
});

el.save.addEventListener('click', () => {
  if (!docState || !canWrite) return;
  setStatus('Saving…');
  window.parent.postMessage(
    { source: REPLY_SOURCE, type: CONTRACT.plugin.saveDoc, document: docState },
    location.origin,
  );
});

el.zoomOut.addEventListener('click', () => {
  zoom = Math.max(0.5, Math.round((zoom - 0.1) * 10) / 10);
  render();
});

el.zoomIn.addEventListener('click', () => {
  zoom = Math.min(1.6, Math.round((zoom + 0.1) * 10) / 10);
  render();
});

el.pagePrev.addEventListener('click', () => goToSheet(currentPageIdx - 1));
el.pageNext.addEventListener('click', () => goToSheet(currentPageIdx + 1));

let scrollRaf = 0;
el.stage.addEventListener(
  'scroll',
  () => {
    if (editMode || totalPages <= 1 || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const top = el.stage.getBoundingClientRect().top;
      const sheets = el.page.querySelectorAll('.dg-sheet');
      let best = 0;
      sheets.forEach((s, idx) => {
        if (s.getBoundingClientRect().top - top <= 80) best = idx;
      });
      if (best !== currentPageIdx) {
        currentPageIdx = best;
        updatePageControls();
      }
    });
  },
  { passive: true },
);

attachPluginChannel({
  plugin: 'docx-gui',
  contractVersion: CONTRACT_VERSION,
  onHostMessage: async (data, ctx) => {
    if (data.type === CONTRACT.host.saved) {
      setStatus(data.ok ? 'Saved.' : data.message || 'Save failed.');
      setTimeout(() => setStatus(''), 2500);
      return;
    }

    if (data.type === CONTRACT.host.open) {
      try {
        setStatus('Opening…');
        canWrite = Boolean(data.canWrite);
        editMode = false;
        selectedImageIndex = -1;
        activeBlockIndex = -1;
        el.name.textContent = data.name || 'document.docx';

        hostAssets = Array.isArray(data.assets) ? data.assets : [];
        if (hostAssets.length > 0) {
          el.assetPick.innerHTML = '<option value="">+ Review figure…</option>';
          hostAssets.forEach((a, i) => {
            const opt = document.createElement('option');
            opt.value = String(i);
            opt.textContent = a.label || a.name || `Figure ${i + 1}`;
            el.assetPick.appendChild(opt);
          });
          el.assetPick.hidden = false;
        } else {
          el.assetPick.hidden = true;
        }

        if (data.document) {
          docState = data.document;
        } else if (data.bytes) {
          const bytes = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes);
          docState = await parseDocxBytes(bytes, data.name || 'document.docx');
        } else {
          throw new Error('No .docx bytes or document provided.');
        }
        setStatus('');
        render();
        ctx.respond(CONTRACT.plugin.opened);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatus(msg);
        ctx.fail(msg);
      }
    }
  },
});
