/**
 * Service Worker helper for Android/Web Share Target (`POST /share`).
 * Loaded via `importScripts('/share-sw.js')` from the generated `sw.js`.
 *
 * Routes directly to the matching reader (`/<slug>/?path=...&name=...`) when the
 * incoming file format is recognized, skipping the hub so Android process kills
 * or cold starts land straight in the target reader. Falls back to `/` (the hub)
 * when no file is present, the format is unknown, or OPFS is unavailable.
 */
(function (globalScope) {
  var EXT_TO_SLUG = {
    pdf: 'pdf',
    docx: 'docs',
    pptx: 'pptx',
    xlsx: 'xlsx',
    xlsm: 'xlsx',
    csv: 'csv',
    tsv: 'csv',
  };

  var MIME_TO_SLUG = {
    'application/pdf': 'pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docs',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsx',
    'text/csv': 'csv',
    'text/tab-separated-values': 'csv',
  };

  var SLUG_DEFAULT_EXT = {
    pdf: 'pdf',
    docs: 'docx',
    pptx: 'pptx',
    xlsx: 'xlsx',
    csv: 'csv',
  };

  /** Naive ASCII substring search over raw bytes. */
  function asciiIndexOf(haystack, needle) {
    outer: for (var i = 0; i + needle.length <= haystack.length; i += 1) {
      for (var j = 0; j < needle.length; j += 1) {
        if (haystack[i + j] !== needle.charCodeAt(j)) continue outer;
      }
      return i;
    }
    return -1;
  }

  /**
   * The format the bytes declare. A renamed file routes to the reader its bytes belong to:
   * %PDF- near the head, or a ZIP whose first entries name word/ppt/xl parts. Plain text
   * (CSV) has no signature — those still route by name and MIME below.
   */
  function sniffFormat(bytes) {
    if (!bytes || bytes.length === 0) return null;
    if (asciiIndexOf(bytes.subarray(0, 1024), '%PDF-') !== -1) return 'pdf';
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      var windowBytes = bytes.subarray(0, Math.min(bytes.length, 65536));
      if (asciiIndexOf(windowBytes, 'word/document.xml') !== -1) return 'docs';
      if (asciiIndexOf(windowBytes, 'ppt/presentation.xml') !== -1) return 'pptx';
      if (asciiIndexOf(windowBytes, 'xl/workbook.xml') !== -1) return 'xlsx';
    }
    return null;
  }

  function slugForFile(name, mime) {
    if (typeof name === 'string' && name.length > 0) {
      var dot = name.lastIndexOf('.');
      if (dot !== -1 && dot < name.length - 1) {
        var ext = name.slice(dot + 1).toLowerCase();
        if (Object.prototype.hasOwnProperty.call(EXT_TO_SLUG, ext)) {
          return EXT_TO_SLUG[ext];
        }
      }
    }
    if (typeof mime === 'string' && mime.length > 0) {
      var cleanMime = mime.split(';')[0].trim().toLowerCase();
      if (Object.prototype.hasOwnProperty.call(MIME_TO_SLUG, cleanMime)) {
        return MIME_TO_SLUG[cleanMime];
      }
    }
    return null;
  }

  function routeForShare(name, mime, opfsPath, sniffedSlug) {
    var slug = sniffedSlug || slugForFile(name, mime);
    if (!slug || !opfsPath) return '/';
    var fileName = typeof name === 'string' && name.length > 0 ? name : 'shared.' + (SLUG_DEFAULT_EXT[slug] || 'bin');
    return '/' + slug + '/?path=' + encodeURIComponent(opfsPath) + '&name=' + encodeURIComponent(fileName);
  }

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var hex = '';
    for (var i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  async function ingestToOpfs(bytes) {
    var digest = await crypto.subtle.digest('SHA-256', bytes);
    var hash = toHex(digest);
    var path = 'lembaran/sources/' + hash + '.bin';
    var root = await navigator.storage.getDirectory();
    var appDir = await root.getDirectoryHandle('lembaran', { create: true });
    var sourcesDir = await appDir.getDirectoryHandle('sources', { create: true });
    var fileHandle = await sourcesDir.getFileHandle(hash + '.bin', { create: true });
    var writable = await fileHandle.createWritable();
    await writable.write(bytes);
    await writable.close();
    return path;
  }

  async function handleShareRequest(request) {
    try {
      var formData = await request.formData();
      var file = formData.get('file');
      if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
        return Response.redirect(new URL('/', request.url).href, 303);
      }
      var bytes = new Uint8Array(await file.arrayBuffer());
      // the bytes decide first: a file renamed to a supported extension still routes to the
      // reader that can actually parse it, and only a format with no signature falls to the name
      var sniffed = sniffFormat(bytes);
      var opfsPath = await ingestToOpfs(bytes);
      var target = routeForShare(file.name, file.type, opfsPath, sniffed);
      return Response.redirect(new URL(target, request.url).href, 303);
    } catch (_err) {
      return Response.redirect(new URL('/', request.url).href, 303);
    }
  }

  globalScope.__lembaranShare = {
    slugForFile: slugForFile,
    sniffFormat: sniffFormat,
    routeForShare: routeForShare,
    handleShareRequest: handleShareRequest,
  };

  if (typeof globalScope.addEventListener === 'function' && typeof globalScope.clients !== 'undefined') {
    globalScope.addEventListener('fetch', function (event) {
      var req = event.request;
      if (req.method !== 'POST') return;
      var url = new URL(req.url);
      if (url.origin !== globalScope.location.origin || url.pathname !== '/share') return;
      event.respondWith(handleShareRequest(req));
    });
  }
})(typeof self !== 'undefined' ? self : globalThis);
