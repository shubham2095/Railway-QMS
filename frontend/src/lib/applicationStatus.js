import { titleCase } from './format.js';

/** The current status of an application in plain words, with a tone (ok / wait / bad) for its colour. */
export function applicationStatus(a) {
  switch (a.status) {
    case 'submitted':
    case 'verified':
    case 'eligible':
    case 'waitlisted':
      return { tone: 'wait', text: 'Waiting for approval', detail: 'The clerk is checking your application.' };
    case 'forwarded':
      return { tone: 'wait', text: 'Approved by clerk — waiting for Super Admin approval', detail: 'The clerk has verified your application. The Super Admin decides next.' };
    case 'approved':
    case 'allotted':
      return {
        tone: 'ok',
        text: 'Approved by Super Admin — quarter allotted',
        detail: a.quarter_number ? `Quarter ${a.quarter_number}${a.colony_name ? ` · ${a.colony_name}` : ''}` : 'A quarter has been allotted to you.',
      };
    case 'rejected':
      return { tone: 'bad', text: a.forwarded_at ? 'Rejected by Super Admin' : 'Rejected by clerk', detail: a.remarks ? `Reason: ${a.remarks}` : '' };
    case 'withdrawn':
      return { tone: 'idle', text: 'Withdrawn', detail: '' };
    default:
      return { tone: 'idle', text: titleCase(a.status), detail: '' };
  }
}

export const STATUS_BOX = {
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  wait: 'border-amber-200 bg-amber-50 text-amber-800',
  bad: 'border-red-200 bg-red-50 text-red-800',
  idle: 'border-edge bg-canvas text-slate-600',
};
