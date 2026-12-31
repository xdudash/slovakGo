import { APP_IDS, APPS } from "../../../shared/apps";
import { setAdminScope, useAdminScope, type AdminScope } from "../../services/adminScope";
import { useAppStore } from "../../store/useAppStore";

const OPTIONS: Array<{ id: AdminScope; code: string; name: string }> = [
  { id: "all", code: String(APP_IDS.length), name: "Усі застосунки" },
  ...APP_IDS.map((id) => ({ id, code: id.toUpperCase(), name: APPS[id].name })),
];

export function AppBadge({ app }: { app: AdminScope }) {
  const option = OPTIONS.find((o) => o.id === app) ?? OPTIONS[1];
  return <span className={`app-badge app-badge--${option.id}`} title={option.name}>{option.code}</span>;
}

/** Sidebar list on desktop, a row of chips above the page on phones. */
export function AdminAppSwitcher({ placement }: { placement: "sidebar" | "top" }) {
  const scope = useAdminScope();
  const choose = (next: AdminScope) => {
    if (next === scope) return;
    setAdminScope(next);
    void useAppStore.getState().refreshLessons();
  };
  return (
    <div className={`admin-app-switcher admin-app-switcher--${placement}`} role="group" aria-label="Застосунок">
      {OPTIONS.map((o) => (
        <button key={o.id} type="button" aria-pressed={scope === o.id} onClick={() => choose(o.id)}>
          <AppBadge app={o.id} /><span>{o.name}</span>
        </button>
      ))}
    </div>
  );
}
