import { useState } from 'react';
import { useHeader } from '../components/Layout.jsx';
import SignaturePad from '../components/SignaturePad.jsx';
import { Async, Card, ErrorBanner } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useFlash } from '../lib/flash.jsx';
import { fmtDateTime } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';

/** The SSE/Estate's signature, put on every possession slip that they sign. */
export default function Signature() {
  useHeader('My Signature', 'Used to sign the possession slips');
  const q = useApi('/signature');
  const flash = useFlash();
  const act = useAction();
  const [image, setImage] = useState(null);

  const save = async () => {
    const res = await act.run(() => api.put('/signature', { image }));
    if (res) { flash.success(res.message); q.reload(); }
  };
  const remove = async () => {
    if (!window.confirm('Remove your saved signature? You will have to add it again before you can sign a slip.')) return;
    const res = await act.run(() => api.del('/signature'));
    if (res) { flash.success(res.message); q.reload(); }
  };

  return (
    <Async q={q}>
      {({ has_signature: has, image: saved, updated_at: at }) => (
        <div className="mx-auto max-w-2xl space-y-6">
          <ErrorBanner error={act.error} />
          <Card title="Saved signature" subtitle={has ? `Saved on ${fmtDateTime(at)}` : 'You have not saved a signature yet'}>
            {has ? (
              <>
                <img src={saved} alt="Your signature" className="max-h-32 rounded-lg border border-edge bg-white p-2" />
                <button className="btn-ghost mt-3 text-rose-700" onClick={remove} disabled={act.busy}>Remove</button>
              </>
            ) : <p className="text-sm text-slate-500">A possession slip can be signed only after you add your signature here.</p>}
          </Card>
          <Card title={has ? 'Replace the signature' : 'Add your signature'} subtitle="Sign in the box with the mouse or your finger, or use a picture of your signature on white paper">
            <SignaturePad onChange={setImage} />
            <button className="btn-primary mt-4" onClick={save} disabled={act.busy || !image}>Save signature</button>
          </Card>
          <p className="text-xs text-slate-400">Your signature is printed on a slip only when you press "Sign the slip", together with your name, the date and time and a verification number.</p>
        </div>
      )}
    </Async>
  );
}
