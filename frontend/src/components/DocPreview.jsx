import { useEffect, useState } from 'react';
import { Icon, Spinner } from './ui.jsx';

const isImage = (doc) => /^image\//.test(doc.mime ?? '') || /\.(jpe?g|png)$/i.test(doc.original_name ?? '');

/**
 * "View" button: opens the document in a pop-up window on the same page (PDF or image), without leaving the application.
 * The pop-up also has Download and "Open in new tab".
 */
export default function DocPreview({ doc, label = 'View', className = 'btn-ghost btn-xs' }) {
  const [open, setOpen] = useState(false);
  const src = `/api/documents/${doc.id}?inline=1`;
  const [blobUrl, setBlobUrl] = useState(null);
  const [error, setError] = useState('');

  // fetch the file first: a missing / forbidden file gives a clear message instead of a broken picture or raw JSON
  useEffect(() => {
    if (!open) return undefined;
    let url = null;
    let cancelled = false;
    setBlobUrl(null);
    setError('');
    (async () => {
      try {
        const res = await fetch(src, { credentials: 'same-origin' });
        if (!res.ok) {
          let msg = `The file could not be opened (${res.status}).`;
          try { msg = (await res.json()).message || msg; } catch { /* not JSON */ }
          if (!cancelled) setError(msg);
          return;
        }
        url = URL.createObjectURL(await res.blob());
        if (!cancelled) setBlobUrl(url); else URL.revokeObjectURL(url);
      } catch {
        if (!cancelled) setError('Cannot reach the server.');
      }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [open, src]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6" onClick={() => setOpen(false)} role="dialog" aria-modal="true" aria-label={`Preview of ${doc.original_name}`}>
          <div className="flex h-full max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 border-b border-edge px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <Icon name="doc" className="h-4 w-4 shrink-0 text-slate-400" />
                <p className="truncate text-sm font-semibold text-ink">{doc.title ?? doc.original_name}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a href={src} target="_blank" rel="noreferrer" className="btn-ghost btn-xs">Open in new tab</a>
                <a href={`/api/documents/${doc.id}`} className="btn-ghost btn-xs">Download</a>
                <button type="button" onClick={() => setOpen(false)} className="btn-ghost btn-xs" aria-label="Close preview">Close ✕</button>
              </div>
            </div>
            <div className="min-h-0 flex-1 bg-canvas">
              {error ? (
                <div className="flex h-full items-center justify-center p-6 text-center text-sm text-signal">{error}</div>
              ) : !blobUrl ? (
                <div className="flex h-full items-center justify-center"><Spinner /></div>
              ) : isImage(doc) ? (
                <div className="flex h-full items-center justify-center overflow-auto p-3"><img src={blobUrl} alt={doc.original_name} className="max-h-full max-w-full object-contain" /></div>
              ) : (
                <iframe title={doc.original_name} src={blobUrl} className="h-full w-full border-0" />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
