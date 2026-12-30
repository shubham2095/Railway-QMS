import { first } from '../db.js';

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/**
 * The service details an employee typed in an earlier vacation or possession-slip request (the newest one wins),
 * so that the next form can be pre-filled. The employee can still change every value.
 */
export async function previousDetails(profileId) {
  const vac = await first('SELECT form_data, created_at FROM vacation_requests WHERE employee_profile_id = ? AND form_data IS NOT NULL ORDER BY id DESC LIMIT 1', [profileId]);
  const pos = await first('SELECT data, submitted_at FROM possession_slips WHERE employee_profile_id = ? AND data IS NOT NULL ORDER BY id DESC LIMIT 1', [profileId]);
  const v = parse(vac?.form_data);
  const p = parse(pos?.data);
  const pick = (...vals) => vals.find((x) => x !== undefined && x !== null && String(x).trim() !== '') ?? '';
  // whichever was filled in last comes first
  const posFirst = p && (!v || new Date(pos.submitted_at ?? 0) >= new Date(vac?.created_at ?? 0));
  const [a, b] = posFirst ? [p, v] : [v, p];
  return {
    office_address: pick(a?.office_address, b?.office_address),
    bill_preparing_authority: pick(a?.bill_preparing_authority, b?.bill_preparing_authority),
    bill_unit_no: pick(a?.bill_unit_no, b?.bill_unit_no),
    pf_no: pick(a?.pf_no, a?.pf_account_no, b?.pf_no, b?.pf_account_no),
    aadhaar_no: pick(a?.aadhaar_no, b?.aadhaar_no),
    postal_address: pick(v?.postal_address),
    id_card_no: pick(a?.id_card_no, b?.id_card_no),
  };
}
