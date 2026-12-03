import { useEffect } from 'react';
import { actions, saveNow, useStore } from './model/store';
import { openRepo, isTauri } from './storage/repo';
import { Canvas, dropPoint } from './canvas/Canvas';
import { isOverViewport } from './canvas/runtime';
import { addFiles } from './model/importing';
import { TopBar } from './ui/TopBar';
import { Toolbar } from './ui/Toolbar';
import { ContextMenu } from './ui/ContextMenu';
import { useShortcuts } from './ui/useShortcuts';
import { useClipboard } from './ui/clipboard';
import { InboxPanel, TrashPanel } from './ui/Panels';
import { SearchPanel } from './ui/SearchPanel';
import { LabelPicker } from './ui/Labels';
import { DocumentOverlay } from './doc/DocumentView';
import { SketchEditorOverlay } from './draw/SketchEditor';
import { PresentBar, usePresent } from './ui/Presentation';
import { MilanoteImportDialog } from './import/MilanoteImport';
import { ScriptOverlay } from './script/ScriptEditor';
import { ShotDialog } from './draw/ShotDialog';
import { VideoReviewOverlay } from './video/VideoReview';
import { ConfirmDialog } from './ui/Confirm';
import { PropertiesBar } from './canvas/PropertiesBar';
import { scheduleMediaCleanup } from './storage/mediaCleanup';
import { dropOnFrame, hoverFrame } from './draw/frameDrop';
import { AiDialog } from './ai/AiDialog';
import { FrameImageDialog } from './ai/FrameImage';
import { AskBoardsDialog } from './ai/boardAi';
import { AiSettingsDialog } from './ai/AiSettings';
import { tr } from './i18n';

function Toast() {
  const toast = useStore((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => actions.hideToast(), 3600);
    return () => clearTimeout(t);
  }, [toast]);
  return toast ? (
    <div className="toast" role="status">
      {toast}
    </div>
  ) : null;
}

export function App() {
  const ready = useStore((s) => s.ready);
  const theme = useStore((s) => s.theme);
  const panel = useStore((s) => s.panel);
  const presenting = usePresent((s) => s.active);
  useShortcuts();
  useClipboard();

  useEffect(() => {
    openRepo()
      .then((repo) => actions.init(repo))
      .then(() => scheduleMediaCleanup())
      .catch((error) => {
        console.error(error);
        actions.showToast(tr('Не удалось открыть хранилище данных'));
      });
    const flush = () => void saveNow();
    const onHidden = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onHidden);
    let unlisten: (() => void) | undefined;
    let unlistenDrop: (() => void) | undefined;
    if (isTauri()) {
      // Files dragged in from Finder arrive as paths, so large videos are copied natively.
      import('@tauri-apps/api/webview').then(({ getCurrentWebview }) =>
        getCurrentWebview()
          .onDragDropEvent((event) => {
            const ratio = window.devicePixelRatio || 1;
            if (event.payload.type === 'leave') return hoverFrame(null);
            const x = event.payload.position.x / ratio;
            const y = event.payload.position.y / ratio;
            // While dragging: show which storyboard frame would take the picture.
            if (event.payload.type === 'over' || event.payload.type === 'enter') return hoverFrame(x, y);
            if (event.payload.paths.length === 0 || !isOverViewport(x, y)) return hoverFrame(null);
            const rest = dropOnFrame(x, y, event.payload.paths);
            if (!rest.length) return;
            const { point, parent } = dropPoint(x, y);
            void addFiles(rest, point, parent);
          })
          .then((fn) => (unlistenDrop = fn)),
      );
      import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
        getCurrentWindow()
          .onCloseRequested(async () => {
            // Everything is written before the window may close (closing it quits the app).
            await saveNow();
          })
          .then((fn) => (unlisten = fn)),
      );
    }
    return () => {
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onHidden);
      unlisten?.();
      unlistenDrop?.();
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (!ready) return <div className="loading">{tr("Загрузка…")}</div>;
  return (
    <div className={`app${presenting ? ' presenting' : ''}`}>
      {!presenting && <TopBar />}
      <div style={{ position: 'relative', flex: '1 1 auto', display: 'flex', minHeight: 0 }}>
        <Canvas />
        {!presenting && <Toolbar />}
        {!presenting && panel === 'inbox' && <InboxPanel />}
        {!presenting && panel === 'trash' && <TrashPanel />}
        <PresentBar />
        {!presenting && <PropertiesBar />}
        <Toast />
      </div>
      {panel === 'search' && <SearchPanel />}
      <ContextMenu />
      <LabelPicker />
      <DocumentOverlay />
      <SketchEditorOverlay />
      <ScriptOverlay />
      <ShotDialog />
      <VideoReviewOverlay />
      <AskBoardsDialog />
      <FrameImageDialog />
      <AiDialog />
      <AiSettingsDialog />
      <ConfirmDialog />
      <MilanoteImportDialog />
    </div>
  );
}
