import { INVENTORY_CONDITIONS, INVENTORY_ITEMS } from '../lib/constants.js';
import { fmtDateTime, inr } from '../lib/format.js';

/** The empty Inventory Form: every fitting of the printed list, one of each, in good condition. */
export const blankInventory = () => ({
  items: INVENTORY_ITEMS.map((name) => ({ name, quantity: 1, condition: 'good', remarks: '' })),
  all_complete: true, damage_charges: '', remarks: '',
});

/**
 * The Inventory Form (list of fittings and fixtures at the time of vacation, Delhi Area Housing Committee).
 * `edit` shows inputs (the inspection step); otherwise it is the form as it was filled in.
 */
export default function InventoryForm({ value, onChange, edit = false, printable = false }) {
  const setItem = (i, patch) => {
    const items = value.items.map((it, j) => (j === i ? { ...it, ...patch } : it));
    // a missing fitting means the list is not complete (the box can still be changed by hand afterwards)
    onChange({ ...value, items, ...(patch.condition ? { all_complete: !items.some((it) => it.condition === 'missing') } : {}) });
  };
  const tone = { good: 'text-emerald-700', damaged: 'text-amber-700', missing: 'text-rose-700' };
  return (
    <div className={printable ? 'print-area rounded-xl border border-edge bg-white p-6' : ''}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
              <th className="th">#</th><th className="th">Fitting / fixture</th><th className="th">Qty</th><th className="th">Condition</th><th className="th">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {value.items.map((it, i) => (
              <tr key={it.name} className="border-b border-edge last:border-0">
                <td className="td w-8 text-slate-400">{i + 1}</td>
                <td className="td font-medium text-ink">{it.name}</td>
                <td className="td w-20">
                  {edit ? <input type="number" min="0" max="999" className="input-sm mt-0 w-16" value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} aria-label={`${it.name} quantity`} /> : it.quantity}
                </td>
                <td className="td w-36">
                  {edit ? (
                    <select className="input-sm mt-0" value={it.condition} onChange={(e) => setItem(i, { condition: e.target.value })} aria-label={`${it.name} condition`}>
                      {Object.entries(INVENTORY_CONDITIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  ) : <span className={`font-medium ${tone[it.condition]}`}>{INVENTORY_CONDITIONS[it.condition] ?? it.condition}</span>}
                </td>
                <td className="td">
                  {edit ? <input className="input-sm mt-0 w-full" maxLength={200} value={it.remarks ?? ''} onChange={(e) => setItem(i, { remarks: e.target.value })} aria-label={`${it.name} remarks`} /> : (it.remarks || <span className="text-slate-300">—</span>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 space-y-3 border-t border-edge pt-4 text-sm">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Remarks by SSE/Estate representative</p>
        <label className="flex items-center gap-2 text-rail">
          {edit
            ? <input type="checkbox" checked={!!value.all_complete} onChange={(e) => onChange({ ...value, all_complete: e.target.checked })} className="rounded border-edge text-rail focus:ring-rail" />
            : <span className={value.all_complete ? 'text-emerald-600' : 'text-rose-600'}>{value.all_complete ? '✓' : '✗'}</span>}
          All the Engg. &amp; Elect. fittings / fixtures are complete
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-600">Amount to be recovered as &ldquo;DAMAGE CHARGES&rdquo;:</span>
          {edit
            ? <input type="number" min="0" step="0.01" className="input-sm mt-0 w-32" value={value.damage_charges} onChange={(e) => onChange({ ...value, damage_charges: e.target.value })} aria-label="Damage charges" />
            : <span className="font-semibold text-ink">{inr(value.damage_charges ?? 0, 2)}</span>}
        </div>
        {edit
          ? <textarea rows="2" className="input mt-0" placeholder="Other remarks (optional)" value={value.remarks ?? ''} onChange={(e) => onChange({ ...value, remarks: e.target.value })} />
          : value.remarks && <p className="text-slate-600">{value.remarks}</p>}
        {!edit && value.filled_by && <p className="text-[11px] text-slate-400">Filled in by {value.filled_by} &middot; {fmtDateTime(value.filled_at)}</p>}
        <div className="flex justify-between pt-6 text-xs text-slate-500"><span>JE/SSE/Electrical (Sig with seal/stamp)</span><span>JE/SSE/Works/Rep. (Sig with seal/stamp)</span></div>
      </div>
    </div>
  );
}
