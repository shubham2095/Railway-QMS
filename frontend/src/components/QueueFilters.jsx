import { useSearchParams } from 'react-router-dom';
import { CATEGORIES } from '../lib/constants.js';

const SERVICE = { essential: 'Essential', non_essential: 'Non-essential' };

/**
 * Filters of a queue (essential / non-essential, social category) and the Excel export of exactly what the filters show.
 * `base` is the API path of the queue: '/approval-queue'. The filters live in the URL (?service_type=&category=).
 */
export default function QueueFilters({ base, type }) {
  const [params, setParams] = useSearchParams();
  const service = params.get('service_type') ?? '';
  const category = params.get('category') ?? '';
  const set = (k) => (e) => {
    const next = new URLSearchParams(params);
    if (e.target.value) next.set(k, e.target.value); else next.delete(k);
    setParams(next);
  };
  const clear = () => {
    const next = new URLSearchParams(params);
    next.delete('service_type'); next.delete('category');
    setParams(next);
  };
  const request = params.get('request') ?? 'popular';
  const exportQuery = new URLSearchParams({ type, request, ...(service ? { service_type: service } : {}), ...(category ? { category } : {}) });
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div>
        <label className="lbl-up" htmlFor="qf-service">Service</label>
        <select id="qf-service" value={service} onChange={set('service_type')} className="input-sm mt-1">
          <option value="">All</option>
          {Object.entries(SERVICE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <div>
        <label className="lbl-up" htmlFor="qf-category">Social category</label>
        <select id="qf-category" value={category} onChange={set('category')} className="input-sm mt-1">
          <option value="">All</option>
          {Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      {(service || category) && <button type="button" onClick={clear} className="pb-2 text-xs font-medium text-slate-500 hover:underline">Clear filters</button>}
      <a href={`/api${base}/export?${exportQuery}`} className="btn-ghost ml-auto" download>
        Export to Excel{service || category ? ' (filtered)' : ''}
      </a>
    </div>
  );
}
