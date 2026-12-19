import { useEffect, useState } from 'react';
import { useApi } from '../lib/hooks.js';
import { quarterTypeLabel } from '../lib/constants.js';

export const MAX_CHOICES = 5;
export const MIN_CHOICES = 3; // the first three choices are mandatory (fewer only when the list itself has fewer colonies)
export const requiredChoices = (listSize) => Math.min(MIN_CHOICES, listSize ?? MIN_CHOICES);
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th'];

/** Returns a message when the choices break a rule (a gap, or the same colony twice), else null. */
export function colonyProblem(choices, listSize) {
  const names = choices.map((c) => c.trim());
  const need = requiredChoices(listSize);
  if (!names[0]) return need > 1 ? `Choose at least ${need} colonies: your 1st, 2nd and 3rd choice are required.` : 'Choose your 1st choice colony.';
  for (let i = 1; i < names.length; i++) {
    if (names[i] && !names[i - 1]) return `Fill the ${ORDINAL[i - 1]} choice before the ${ORDINAL[i]} one.`;
  }
  const filled = names.filter(Boolean).length;
  if (filled < need) return `Choose at least ${need} colonies (${ORDINAL.slice(0, need).join(', ')} choice). You have chosen ${filled}.`;
  const seen = new Set();
  for (const n of names) {
    if (!n) continue;
    if (seen.has(n.toLowerCase())) return `"${n}" is chosen twice - each choice must be a different colony.`;
    seen.add(n.toLowerCase());
  }
  return null;
}

function useDebounced(value, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const Arrow = ({ up }) => (
  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></svg>
);

/**
 * Up to five preferred colonies in order of priority (1 = most wanted).
 * The choices come only from the quarter master: every box is a drop-down of the colonies that have quarters of the
 * chosen type in the employee's station (a colony picked in one box is not offered in the others).
 */
export default function ColonyPreferences({ value, onChange, quarterType, station, onLoaded }) {
  const debouncedStation = useDebounced(station.trim());
  const q = useApi('/colonies', { type: quarterType, station: debouncedStation, choices: 1 });
  const options = q.data?.data ?? [];
  const need = requiredChoices(options.length);
  const problem = colonyProblem(value, options.length);
  const touched = value.some((v) => v.trim());
  const noList = !q.loading && options.length === 0;

  const setAt = (i, v) => onChange(value.map((x, j) => (j === i ? v : x)));
  const clearAt = (i) => onChange([...value.filter((_, j) => j !== i), '']); // remove and shift the lower choices up
  const move = (i, d) => {
    const next = [...value];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  // a colony already chosen in another box is not offered again (the box's own value stays selectable)
  const offered = (i) => options.filter((o) => o.colony_name === value[i] || !value.some((v, j) => j !== i && v === o.colony_name));
  // a choice that is no longer in the list for the selected type / station is dropped; tell the form whether there is a list at all
  useEffect(() => {
    if (!q.data) return;
    onLoaded?.(options.length);
    const names = new Set(options.map((o) => o.colony_name));
    const kept = value.filter((v) => v && names.has(v));
    const next = [...kept, ...Array(value.length - kept.length).fill('')];
    if (next.some((v, i) => v !== value[i])) onChange(next);
  }, [q.data]);

  return (
    <div className="sm:col-span-2">
      <label className="lbl">
        Preferred colonies — in order of priority{!noList && <span className="text-signal"> *</span>}
      </label>
      <p className="mt-0.5 text-xs text-slate-500">
        Choose {need > 1 ? <>at least <b>{need}</b> and up to {MAX_CHOICES}</> : <>up to {MAX_CHOICES}</>} colonies / locations from the list ({need > 1 ? `the first ${need} are required` : 'the 1st is required'}). Your <b>1st choice</b> is the one you want most; it is considered first when a quarter falls vacant.
      </p>
      <p className="mt-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">
        Colonies with {quarterTypeLabel(quarterType)} quarters{station.trim() ? ` · ${station.trim()}` : ''}
      </p>
      {q.data && q.data.station_matched === false && (
        <p className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">No colony matches the station &quot;{station.trim()}&quot;, so all colonies with {quarterTypeLabel(quarterType)} quarters are shown.</p>
      )}
      {noList ? (
        <p className="mt-2 rounded-lg bg-canvas px-3 py-2.5 text-sm text-slate-500">No colonies are listed for {quarterTypeLabel(quarterType)} quarters yet, so there is nothing to choose. You can apply without a colony choice.</p>
      ) : (
        <ol className="mt-2 space-y-2">
          {value.map((v, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold ring-1 ${
                i === 0 ? 'bg-rail text-white ring-rail' : 'bg-canvas text-rail ring-edge'
              }`} title={`${ORDINAL[i]} choice`}>{i + 1}</span>
              <select
                name={`colony_${i + 1}`} value={v} onChange={(e) => setAt(i, e.target.value)}
                required={i < need} aria-label={`${ORDINAL[i]} choice colony`}
                className="input mt-0 min-w-0 flex-1 basis-40" disabled={q.loading || (i > 0 && !value[i - 1])}
              >
                <option value="">{q.loading ? 'Loading…' : i < need ? `${ORDINAL[i]} choice (required) — select a colony` : `${ORDINAL[i]} choice (optional)`}</option>
                {offered(i).map((o) => (
                  <option key={o.colony_name} value={o.colony_name}>{o.colony_name}</option>
                ))}
              </select>
              <div className="flex w-full shrink-0 items-center gap-1 pl-10 sm:w-auto sm:pl-0">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0 || !v.trim()} aria-label={`Move choice ${i + 1} up`}
                  className="rounded-md border border-edge p-1.5 text-slate-500 hover:bg-canvas disabled:opacity-30"><Arrow up /></button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === value.length - 1 || !v.trim() || !value[i + 1].trim()} aria-label={`Move choice ${i + 1} down`}
                  className="rounded-md border border-edge p-1.5 text-slate-500 hover:bg-canvas disabled:opacity-30"><Arrow /></button>
                <button type="button" onClick={() => clearAt(i)} disabled={!v.trim()} aria-label={`Clear choice ${i + 1}`}
                  className="rounded-md border border-edge px-2 py-1 text-xs font-medium text-signal hover:bg-canvas disabled:opacity-30">Clear</button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {touched && problem && <p className="mt-2 text-xs text-rose-600" role="alert">{problem}</p>}
    </div>
  );
}
