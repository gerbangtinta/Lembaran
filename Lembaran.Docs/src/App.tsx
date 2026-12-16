import { useCallback, useEffect, useRef, useState } from 'react';
import { readSource, type DocumentSource } from '@lembaran/framework';
import { EmptyState, onZoomRequest, useFullscreen, useIsMobile } from '@lembaran/ui';
import type { DocxEngineSession, TextMeasurer } from './engine';
import { OPEN_DOCX_MIME, openFromDisk } from './feature/open';
import { newBlankDocx, openDocx } from './feature/render';
import { forceSaveToDrive, SaveConflictError, writeDocx, type SaveTarget } from './feature/edit';
import { fitZoom, stepZoom } from './feature/zoom';
import { DocsMobileShell } from './presentations/mobile/DocsMobileShell';
import { WordShell } from './presentations/layout/WordShell';
import type { EditorCommand, WordEditorHandle, WordEditorInfo } from './presentations/layout/WordEditor';

interface Props {
  source?: DocumentSource | null;
  /** the hub's New button: start straight into a blank editable document */
  autoNew?: boolean;
}

/** What this window is showing: a byte source from the hub, or a blank document created here. */
interface OpenDoc {
  name: string;
  /** null means a new blank document that has never touched disk */
  source: DocumentSource | null;
}

export function DocsApp({ source = null, autoNew = false }: Props) {
  const [doc, setDoc] = useState<OpenDoc | null>(() => {
    if (source) return { name: source.name, source };
    // the hub's New button: a blank document the reader is also a writer for
    if (autoNew) return { name: 'Document1.docx', source: null };
    return null;
  });
  const [session, setSession] = useState<DocxEngineSession | null>(null);
  const [measurer, setMeasurer] = useState<TextMeasurer | null>(null);
  const [info, setInfo] = useState<WordEditorInfo | null>(null);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'new' | 'open' | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wordRef = useRef<WordEditorHandle | null>(null);
  const loadToken = useRef(0);
  const sessionRef = useRef<DocxEngineSession | null>(null);
  const measurerRef = useRef<TextMeasurer | null>(null);
  const saveTargetRef = useRef<SaveTarget | null>(null);
  const dirtyRef = useRef(false);
  const newDocCounter = useRef(autoNew ? 1 : 0);

  const mobile = useIsMobile();
  const fullscreen = useFullscreen(rootRef);

  const markDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  }, []);

  /* ---------- open / new ---------- */

  useEffect(() => {
    if (!doc) return;
    const token = (loadToken.current += 1);
    setBusy(true);
    setError(null);
    setSession(null);
    setMeasurer(null);
    setInfo(null);
    setQuery('');
    setFindOpen(false);
    markDirty(false);
    setStatus(null);
    setConflict(false);
    setConfirmAction(null);
    setFit(true);

    const run = async () => {
      const opened = doc.source
        ? await openDocx(doc.source.kind === 'bytes' ? doc.source.bytes : await readSource(doc.source.path))
        : await newBlankDocx();
      if (token !== loadToken.current) return;
      sessionRef.current = opened.session;
      measurerRef.current = opened.measurer;
      saveTargetRef.current = {
        path: doc.source && doc.source.kind === 'opfs' ? doc.source.path : '',
        name: doc.name,
        mime: doc.source?.mime ?? OPEN_DOCX_MIME,
      };
      setSession(opened.session);
      setMeasurer(opened.measurer);
      setBusy(false);
    };

    void run().catch((reason: unknown) => {
      if (token !== loadToken.current) return;
      setBusy(false);
      setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => {
      loadToken.current += 1;
    };
  }, [doc, markDirty]);

  const openFromPicker = useCallback(async () => {
    setOpening(true);
    setError(null);
    try {
      const opened = await openFromDisk();
      if (!opened) return;
      setDoc({
        name: opened.name,
        source: { kind: 'opfs', path: opened.path, name: opened.name, mime: opened.mime },
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  }, []);

  const startNew = useCallback(() => {
    newDocCounter.current += 1;
    setDoc({ name: `Document${newDocCounter.current}.docx`, source: null });
  }, []);

  const requestNew = useCallback(() => {
    if (dirtyRef.current) setConfirmAction('new');
    else startNew();
  }, [startNew]);

  const requestOpen = useCallback(() => {
    if (dirtyRef.current) setConfirmAction('open');
    else void openFromPicker();
  }, [openFromPicker]);

  /* ---------- save ---------- */

  const save = useCallback(
    async (mode: 'save' | 'copy' | 'replace-drive') => {
      const s = sessionRef.current;
      const target = saveTargetRef.current;
      if (!s || !target) return;
      setSaving(true);
      setStatus(null);
      try {
        const bytes = await s.save();
        const outcome =
          mode === 'replace-drive'
            ? await forceSaveToDrive({ bytes, target })
            : await writeDocx({ bytes, target, overwrite: mode === 'save' });
        if (outcome.path) saveTargetRef.current = { ...target, path: outcome.path };
        if (outcome.kind === 'file') {
          markDirty(false);
          setConflict(false);
          setStatus('Saved');
        } else {
          setStatus('Saved a copy');
        }
        // the caret goes back to the words, the way Word does after a save
        wordRef.current?.focus();
      } catch (reason) {
        if (reason instanceof SaveConflictError) {
          setConflict(true);
          setStatus(null);
        } else {
          setStatus(reason instanceof Error ? reason.message : String(reason));
        }
      } finally {
        setSaving(false);
      }
    },
    [markDirty],
  );

  /* ---------- find ---------- */

  const confirmSave = useCallback(() => {
    const action = confirmAction;
    setConfirmAction(null);
    void save('save').then(() => {
      // a failed or conflicted save keeps the document open — the user decides there first
      if (dirtyRef.current) return;
      if (action === 'new') startNew();
      else void openFromPicker();
    });
  }, [confirmAction, openFromPicker, save, startNew]);

  const confirmDiscard = useCallback(() => {
    const action = confirmAction;
    setConfirmAction(null);
    if (action === 'new') startNew();
    else void openFromPicker();
  }, [confirmAction, openFromPicker, startNew]);

  /* ---------- find ---------- */

  const applyQuery = useCallback((value: string) => {
    setQuery(value);
    wordRef.current?.setFind(value);
  }, []);

  const stepHit = useCallback((direction: 1 | -1) => {
    wordRef.current?.stepFind(direction);
  }, []);

  const toggleFind = useCallback((openFind: boolean) => {
    setFindOpen(openFind);
    if (!openFind) {
      setQuery('');
      wordRef.current?.setFind('');
    }
  }, []);

  /* ---------- zoom ---------- */

  const zoomIn = useCallback(() => {
    setFit(false);
    setZoom((value) => stepZoom(value, 1));
  }, []);

  const zoomOut = useCallback(() => {
    setFit(false);
    setZoom((value) => stepZoom(value, -1));
  }, []);

  const fitNow = useCallback(() => setFit(true), []);

  useEffect(() => onZoomRequest((direction) => (direction === 1 ? zoomIn() : zoomOut())), [zoomIn, zoomOut]);

  useEffect(() => {
    const stage = scrollRef.current;
    if (!stage) return;
    const update = () => setViewportWidth(stage.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [session, mobile]);

  const pageWidth = info?.pageWidthPx ?? 0;

  useEffect(() => {
    if (!fit || pageWidth <= 0 || viewportWidth <= 0) return;
    setZoom(fitZoom(viewportWidth, pageWidth));
  }, [fit, pageWidth, viewportWidth]);

  /* ---------- editor wiring ---------- */

  const handleInfo = useCallback((next: WordEditorInfo) => setInfo(next), []);

  const handleChange = useCallback(() => {
    if (!dirtyRef.current) markDirty(true);
    setStatus(null);
  }, [markDirty]);

  const runCommand = useCallback((command: EditorCommand) => {
    wordRef.current?.run(command);
  }, []);

  const goToPage = useCallback((pageIndex: number) => {
    wordRef.current?.scrollToPage(pageIndex);
  }, []);

  const goToHeading = useCallback(
    (blockId: string) => {
      const hit = info?.headings.find((heading) => heading.id === blockId);
      if (!hit) return;
      wordRef.current?.scrollToPage(hit.pageIndex);
    },
    [info],
  );

  /* ---------- keyboard ---------- */

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();
      // only global chords: the document itself owns every other key, including plain letters
      if (key === 'f') {
        event.preventDefault();
        setFindOpen(true);
      } else if (key === 's') {
        event.preventDefault();
        void save('save');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  /* ---------- render ---------- */

  if (!doc) {
    return (
      <div className="lb-root" ref={rootRef}>
        <EmptyState
          tone={error !== null ? 'error' : 'prompt'}
          title={error !== null ? 'Could not read this file' : 'Open a Word document'}
          body={
            error ?? (
              <>
                A <code>.docx</code> file. It is read and edited here, on this device — nothing is uploaded
                and untouched parts of the file are preserved when you save.
              </>
            )
          }
          action={{
            label: error !== null ? 'Try another file' : 'Choose a file',
            onClick: () => void openFromPicker(),
            busy: opening,
          }}
        />
        {!error && (
          <div className="lb-empty-extra">
            <button type="button" className="lb-control" onClick={startNew}>
              New blank document
            </button>
          </div>
        )}
      </div>
    );
  }

  if (mobile) {
    return (
      <DocsMobileShell
        name={doc.name}
        zoom={zoom}
        busy={busy || opening}
        error={error}
        info={info}
        findOpen={findOpen}
        query={query}
        session={session}
        measurer={measurer}
        rootRef={rootRef}
        scrollRef={scrollRef}
        wordRef={wordRef}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onFit={fitNow}
        onFind={toggleFind}
        onQuery={applyQuery}
        onStep={stepHit}
        onInfo={handleInfo}
        onError={setError}
      />
    );
  }

  return (
    <WordShell
      name={doc.name}
      dirty={dirty}
      saving={saving}
      status={status}
      error={error}
      busy={busy || opening}
      session={session}
      measurer={measurer}
      wordRef={wordRef}
      scrollRef={scrollRef}
      zoom={zoom}
      info={info}
      findOpen={findOpen}
      query={query}
      hits={info?.findTotal ?? 0}
      hitIndex={info?.findActive ?? 0}
      fullscreen={fullscreen}
      rootRef={rootRef}
      conflict={conflict}
      confirm={confirmAction}
      onNew={requestNew}
      onOpen={requestOpen}
      onSave={() => void save('save')}
      onSaveCopy={() => void save('copy')}
      onReplaceDrive={() => void save('replace-drive')}
      onDismissConflict={() => setConflict(false)}
      onConfirmSave={confirmSave}
      onConfirmDiscard={confirmDiscard}
      onConfirmCancel={() => setConfirmAction(null)}
      onFind={toggleFind}
      onQuery={applyQuery}
      onStep={stepHit}
      onCommand={runCommand}
      onGoPage={goToPage}
      onGoHeading={goToHeading}
      onInfo={handleInfo}
      onError={setError}
      onChange={handleChange}
      onZoomIn={zoomIn}
      onZoomOut={zoomOut}
      onFit={fitNow}
    />
  );
}
