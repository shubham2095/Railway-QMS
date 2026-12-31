import { QUARTER_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { useApi } from '../lib/hooks.js';
import { Required } from './ui.jsx';

/**
 * Quarter type -> colony -> quarter number, all drop-downs from the quarter master (a quarter that is not in the master cannot be picked).
 * Renders three form cells; the parent puts them in its grid. onChange(patch) gets the changed field and clears the ones that depend on it.
 */
export default function QuarterPicker({ type, colony, number, onChange }) {
  const colonies = useApi('/colonies', { type }, { enabled: !!type });
  const quarters = useApi('/colonies/quarters', { type, colony }, { enabled: !!type && !!colony });
  const colonyList = colonies.data?.data ?? [];
  const numberList = quarters.data?.data ?? [];
  return (
    <>
      <div><label className="lbl">Quarter type<Required /></label>
        <select className="input" required value={type} onChange={(e) => onChange({ quarter_type: e.target.value, colony_name: '', quarter_number: '' })}>
          {QUARTER_TYPES.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}
        </select></div>
      <div><label className="lbl">Colony<Required /></label>
        <select className="input" required value={colony} onChange={(e) => onChange({ colony_name: e.target.value, quarter_number: '' })}>
          <option value="">Select…</option>
          {colonyList.map((c) => <option key={c.colony_name} value={c.colony_name}>{c.colony_name}</option>)}
          {colony && !colonyList.some((c) => c.colony_name === colony) && <option value={colony}>{colony}</option>}
        </select></div>
      <div><label className="lbl">Quarter number<Required /></label>
        <select className="input" required disabled={!colony} value={number} onChange={(e) => onChange({ quarter_number: e.target.value })}>
          <option value="">{colony ? 'Select…' : 'Select the colony first'}</option>
          {numberList.map((n) => <option key={n} value={n}>{n}</option>)}
          {number && !numberList.includes(number) && <option value={number}>{number}</option>}
        </select></div>
    </>
  );
}
