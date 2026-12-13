"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type AdminUser = {
  email: string;
  name: string;
  canManageAdmins?: boolean;
  permissions?: string[];
};

type Lang = "mn" | "en";

const adminSections = [
  { id: "navigation", permission: "navigation.manage", mn: "Толгой цэсний мэдээлэл", en: "Header menu content", src: "/admin/navigation?embedded=1" },
  { id: "implementers", permission: "implementers.manage", mn: "Төсөл хэрэгжүүлэгчид", en: "Project implementers", src: "" },
  { id: "pricing", permission: "pricing.manage", mn: "Үнэ ба багц", en: "Pricing", src: "/admin/pricing?embedded=1" },
  { id: "social", permission: "social.manage", mn: "Мэдээ ба контент", en: "News & content", src: "/admin/social?embedded=1" },
  { id: "accounts", permission: "accounts.manage", mn: "Вэб хэрэглэгчид", en: "Website users", src: "/admin/site-users?embedded=1" },
] as const;

const implementerAreas = [
  { id: "partners", permission: "partners.manage", mn: "Хамтрагч байгууллагууд", en: "Partner organizations", src: "/concept.html?admin=content&embeddedHub=1&section=partners" },
  { id: "people", permission: "people.manage", mn: "Төслийн баг", en: "Project team", src: "/concept.html?admin=content&embeddedHub=1&section=people" },
] as const;

const adminPermissions = new Set([
  "navigation.manage",
  "partners.manage",
  "people.manage",
  "pricing.manage",
  "social.manage",
  "accounts.manage",
]);

function storedLanguage(): Lang {
  try {
    return localStorage.getItem("ibex-lang") === "en" ? "en" : "mn";
  } catch {
    return "mn";
  }
}

export default function AdminPage() {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [lang, setLang] = useState<Lang>("mn");
  const [section, setSection] = useState<string>("implementers");
  const [implementerArea, setImplementerArea] = useState<string>("partners");
  const [iframeDirty, setIframeDirty] = useState(false);

  useEffect(() => {
    document.documentElement.classList.add("admin-hub-open");
    const syncLanguage = () => setLang(storedLanguage());
    const receiveAppearance = (event: MessageEvent) => {
      if (event.origin !== location.origin) return;
      if (event.data?.type === "ibex-global-appearance") syncLanguage();
      if (event.data?.type === "ibex-admin-dirty") setIframeDirty(event.data.dirty === true);
    };
    const appearanceTimer = window.setTimeout(syncLanguage, 0);
    window.addEventListener("storage", syncLanguage);
    window.addEventListener("message", receiveAppearance);

    fetch("/api/admin/session", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          window.location.replace("/admin/login");
          return;
        }
        const payload = await response.json();
        setUser(payload.user);
        setChecking(false);
      })
      .catch(() => window.location.replace("/admin/login"));

    return () => {
      window.clearTimeout(appearanceTimer);
      window.removeEventListener("storage", syncLanguage);
      window.removeEventListener("message", receiveAppearance);
      document.documentElement.classList.remove("admin-hub-open");
    };
  }, []);

  async function logout() {
    if (iframeDirty && !window.confirm(lang === "en" ? "Discard unsaved changes?" : "Хадгалаагүй өөрчлөлтийг цуцлах уу?")) return;
    await fetch("/api/admin/logout", { method: "POST" });
    window.location.replace("/admin/login");
  }

  function changeSection(next: string) {
    if (next === section) return;
    if (iframeDirty && !window.confirm(lang === "en" ? "Discard unsaved changes?" : "Хадгалаагүй өөрчлөлтийг цуцлах уу?")) return;
    setIframeDirty(false);
    setSection(next);
  }

  function changeImplementerArea(next: string) {
    if (next === implementerArea) return;
    if (iframeDirty && !window.confirm(lang === "en" ? "Discard unsaved changes?" : "Хадгалаагүй өөрчлөлтийг цуцлах уу?")) return;
    setIframeDirty(false);
    setImplementerArea(next);
  }

  if (checking) {
    return <main className="admin-gate">{lang === "en" ? "Checking administrator access…" : "Админ эрхийг шалгаж байна…"}</main>;
  }

  const hasWorkspaceAccess = (user?.permissions || []).some((permission) =>
    adminPermissions.has(permission),
  );
  const allowedSections = adminSections.filter((item) => {
    if (item.id === "implementers") return (user?.permissions || []).some(permission => permission === "partners.manage" || permission === "people.manage");
    return (user?.permissions || []).includes(item.permission);
  });
  const activeSection = allowedSections.find((item) => item.id === section) || allowedSections[0];
  const allowedImplementerAreas = implementerAreas.filter((item) => (user?.permissions || []).includes(item.permission));
  const activeImplementerArea = allowedImplementerAreas.find((item) => item.id === implementerArea) || allowedImplementerAreas[0];
  const ui = lang === "en"
    ? { users: "Admin users", home: "Home", logout: "Log out", empty: "You do not have permission to manage a content area." }
    : { users: "Админ хэрэглэгчид", home: "Нүүр хуудас", logout: "Гарах", empty: "Танд удирдах хэсгийн эрх олгогдоогүй байна." };

  return (
    <main className="admin-workspace admin-hub-page">
      <div className="admin-session-bar">
        <span>
          <strong>{user?.name}</strong>
          <small>{user?.email}</small>
        </span>
        {user?.canManageAdmins ? <Link href="/admin/users">{ui.users}</Link> : null}
        <Link href="/" onClick={(event) => { if (iframeDirty && !window.confirm(lang === "en" ? "Discard unsaved changes?" : "Хадгалаагүй өөрчлөлтийг цуцлах уу?")) event.preventDefault(); }}>{ui.home}</Link>
        <button type="button" onClick={logout}>{ui.logout}</button>
      </div>
      <section className="admin-hub-shell admin-hub-single" aria-label="Сайтын админ удирдлага">
        {hasWorkspaceAccess ? (
          <>
            <nav className="admin-hub-tabs" role="tablist" aria-label={lang === "en" ? "Administration sections" : "Админ тохиргооны хэсгүүд"}>
              {allowedSections.map((item) => <button id={`admin-tab-${item.id}`} aria-controls="admin-section-panel" key={item.id} type="button" role="tab" aria-selected={item.id === activeSection?.id} className={item.id === activeSection?.id ? "active" : ""} onClick={() => changeSection(item.id)}>{lang === "en" ? item.en : item.mn}</button>)}
            </nav>
            <div id="admin-section-panel" className="admin-hub-content" role="tabpanel" aria-labelledby={activeSection ? `admin-tab-${activeSection.id}` : undefined}>
              {activeSection?.id === "implementers" && activeImplementerArea ? <div className="admin-subsection-workspace">
                <nav className="admin-subsection-tabs" role="tablist" aria-label={lang === "en" ? "Project implementer areas" : "Төсөл хэрэгжүүлэгчдийн хэсгүүд"}>{allowedImplementerAreas.map((item) => <button id={`admin-implementer-tab-${item.id}`} aria-controls="admin-implementer-panel" key={item.id} type="button" role="tab" aria-selected={item.id === activeImplementerArea.id} className={item.id === activeImplementerArea.id ? "active" : ""} onClick={() => changeImplementerArea(item.id)}>{lang === "en" ? item.en : item.mn}</button>)}</nav>
                <iframe className="admin-subsection-frame" id="admin-implementer-panel" role="tabpanel" aria-labelledby={`admin-implementer-tab-${activeImplementerArea.id}`} key={activeImplementerArea.id} src={activeImplementerArea.src} title={lang === "en" ? activeImplementerArea.en : activeImplementerArea.mn} />
              </div> : activeSection ? <iframe key={activeSection.id} src={activeSection.src} title={lang === "en" ? activeSection.en : activeSection.mn} /> : null}
            </div>
          </>
        ) : (
          <p className="admin-hub-empty">{ui.empty}</p>
        )}
      </section>
    </main>
  );
}
