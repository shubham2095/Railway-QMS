import { useHeader } from '../components/Layout.jsx';
import { Card, Icon } from '../components/ui.jsx';

/**
 * Officers' list - separate from the employee flow (its own form, its own fields, its own list), for the admin and the
 * super admin. The columns and the officer form are added once the field details are final; this page is the place for them.
 */
export default function OfficersList() {
  useHeader('Officers List', 'Officers’ quarter requests — kept apart from the employee flow');
  return (
    <div className="space-y-5">
      <Card flush title="Officers" subtitle="Admin and super admin only">
        <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-canvas text-rail ring-1 ring-edge"><Icon name="users" className="h-6 w-6" /></span>
          <p className="text-sm font-semibold text-ink">No officers on this list yet</p>
          <p className="max-w-md text-sm text-slate-500">
            Officers will have their own form with its own fields, and the officers who apply will be listed here, apart from the employees&rsquo; approval line.
          </p>
        </div>
      </Card>
    </div>
  );
}
