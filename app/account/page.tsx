"use client";
import { apiMessage } from "../lib/api-message";
/* eslint-disable @next/next/no-img-element -- authenticated R2 profile images are streamed from a same-origin API route */

import Link from "next/link";
import { features } from "../../public/package-model.mjs";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { AccountAlert, AccountShell } from "../components/account-shell";
import { useSiteLanguage } from "../lib/use-site-language";

type AccountUser = {
  id: string;
  fullName: string;
  email: string;
  phoneE164: string;
  accountStatus: string;
  emailStatus: string;
  phoneStatus: string;
  emailVerificationRequired: boolean;
  phoneVerificationRequired: boolean;
  locale: "mn" | "en";
  lastLoginAt: string | null;
  profile: {
    percentage: number;
    missing: string[];
    hasProfileImage: boolean;
    profileImageUrl: string | null;
  };
  verification: {
    emailRequired: boolean;
    phoneRequired: boolean;
    emailComplete: boolean;
    phoneComplete: boolean;
    complete: boolean;
  };
};
type Subscription = {
  id: string;
  organizationName: string;
  planId: string;
  planName: string;
  durationMonths: number;
  baseAmountMnt: number | null;
  discountAmountMnt: number;
  finalAmountMnt: number | null;
  plan?: {
    users?: number | null;
    assets?: number | null;
    monthlyMnt?: number | null;
    assignedModules?: string[];
  } | null;
  promotion: {
    nameMn?: string;
    nameEn?: string;
    textMn?: string;
    textEn?: string;
    bonusMonths?: number;
    discountEnabled?: boolean;
    discountType?: string;
    discountValue?: number;
    specialPriceMnt?: number | null;
  } | null;
  paymentStatus: string;
  subscriptionStatus: string;
  startsAt: string | null;
  endsAt: string | null;
  coreWorkspaceUrl: string | null;
  provisioningStatus: string;
  coreTenantId?: string | null;
  provisionedAt?: string | null;
  createdAt: string;
};
type AccountPayload = {
  user: AccountUser;
  subscription: Subscription | null;
  activeSubscription: Subscription | null;
};

const statusLabel: Record<string, [string, string]> = {
  pending: ["Хүлээгдэж байна", "Pending"],
  confirmed: ["Баталгаажсан", "Confirmed"],
  rejected: ["Татгалзсан", "Rejected"],
  payment_pending: [
    "Төлбөрийн баталгаажуулалт хүлээгдэж байна",
    "Payment confirmation pending",
  ],
  quote_requested: ["Үнийн санал хүссэн", "Quote requested"],
  provisioning_pending: [
    "Ажлын орчин бэлтгэж байна",
    "Preparing your workspace",
  ],
  active: ["Идэвхтэй", "Active"],
  expired: ["Хугацаа дууссан", "Expired"],
  cancelled: ["Цуцлагдсан", "Cancelled"],
};

function safeTab() {
  if (typeof window === "undefined") return "overview";
  const tab = new URLSearchParams(window.location.search).get("tab");
  return ["overview", "package", "security"].includes(tab || "")
    ? tab!
    : "overview";
}
function dateText(value: string | null, locale: string) {
  return value
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
        new Date(value),
      )
    : "—";
}
function money(value: number | null, locale: string, isEnglish: boolean) {
  return value === null
    ? isEnglish
      ? "Custom quote"
      : "Үнэ тохиролцоно"
    : `${new Intl.NumberFormat(locale).format(value)} ₮`;
}

export default function AccountPage() {
  const { t, lang } = useSiteLanguage();
  const locale = lang === "en" ? "en-US" : "mn-MN",
    isEnglish = lang === "en";
  const [data, setData] = useState<AccountPayload | null>(null);
  const [tab, setTab] = useState(safeTab);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [fullName, setFullName] = useState("");
  const [profileFile, setProfileFile] = useState<File | null>(null);
  const [phoneCode, setPhoneCode] = useState("");
  const [renderedAt] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const response = await fetch("/api/account/subscription", {
      cache: "no-store",
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => ({})) : {};
    if (!response?.ok) {
      if (response?.status === 401)
        window.location.replace(
          `/login?return_to=${encodeURIComponent("/account")}`,
        );
      else
        setError(
          apiMessage(payload.error, lang) ||
            t("Бүртгэлийг ачаалж чадсангүй.", "Could not load your account."),
        );
      setLoading(false);
      return;
    }
    const next = payload as AccountPayload;
    setData(next);
    setFullName(next.user.fullName);
    setLoading(false);
  }, [t, lang]);
  useEffect(() => {
    const handle = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(handle);
  }, [load]);

  function go(next: string) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }
  async function logout() {
    await fetch("/api/account/logout", { method: "POST" });
    window.location.replace("/");
  }
  async function requestDeletion() {
    if (
      !window.confirm(
        t(
          "Бүртгэл устгах 30 хоногийн хүсэлт үүсгэх үү?",
          "Start the 30-day account deletion request?",
        ),
      )
    )
      return;
    const response = await fetch("/api/account/deletion-request", {
      method: "POST",
    });
    if (response.ok) {
      window.alert(
        t(
          "Устгах хүсэлт бүртгэгдлээ. Бүртгэлээс гарлаа.",
          "Deletion request recorded. You have been signed out.",
        ),
      );
      window.location.replace("/");
    } else
      setError(
        t(
          "Устгах хүсэлтийг бүртгэж чадсангүй.",
          "Could not record the deletion request.",
        ),
      );
  }
  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setWorking(true);
    setError("");
    setMessage("");
    const response = await fetch("/api/account/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName, locale: lang }),
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => ({})) : {};
    if (!response?.ok)
      setError(
        apiMessage(payload.error, lang) ||
          t("Профайлыг хадгалж чадсангүй.", "Could not save your profile."),
      );
    else {
      setMessage(
        t("Профайлын мэдээлэл хадгалагдлаа.", "Profile information saved."),
      );
      await load();
    }
    setWorking(false);
  }
  async function uploadProfileImage() {
    if (!profileFile) return;
    setWorking(true);
    setError("");
    setMessage("");
    const form = new FormData();
    form.set("file", profileFile);
    const response = await fetch("/api/account/profile-image", {
      method: "POST",
      body: form,
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => ({})) : {};
    if (!response?.ok)
      setError(
        apiMessage(payload.error, lang) ||
          t("Зургийг хадгалж чадсангүй.", "Could not save the image."),
      );
    else {
      setProfileFile(null);
      setMessage(t("Профайлын зураг хадгалагдлаа.", "Profile photo saved."));
      await load();
    }
    setWorking(false);
  }
  async function removeProfileImage() {
    if (
      !window.confirm(
        t("Профайлын зургийг устгах уу?", "Remove your profile photo?"),
      )
    )
      return;
    setWorking(true);
    setError("");
    const response = await fetch("/api/account/profile-image", {
      method: "DELETE",
    }).catch(() => null);
    if (!response?.ok)
      setError(t("Зургийг устгаж чадсангүй.", "Could not remove the image."));
    else {
      setMessage(t("Профайлын зураг устлаа.", "Profile photo removed."));
      await load();
    }
    setWorking(false);
  }
  async function phoneVerification(action: "send" | "verify") {
    setWorking(true);
    setError("");
    setMessage("");
    const response = await fetch("/api/account/phone-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, code: phoneCode }),
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => ({})) : {};
    if (!response?.ok)
      setError(
        apiMessage(payload.error, lang) ||
          t(
            "Утасны баталгаажуулалтыг хийж чадсангүй.",
            "Could not verify the phone.",
          ),
      );
    else {
      setPhoneCode("");
      setMessage(
        apiMessage(payload.message, lang) ||
          t(
            "Утасны баталгаажуулалт шинэчлэгдлээ.",
            "Phone verification updated.",
          ),
      );
      await load();
    }
    setWorking(false);
  }
  const subscription = data?.subscription || null;
  const currentSubscription = data?.activeSubscription || subscription;
  const remaining = currentSubscription?.endsAt
    ? Math.max(
        0,
        Math.ceil(
          (new Date(currentSubscription.endsAt).getTime() - renderedAt) / 86_400_000,
        ),
      )
    : null;
  const status = subscription
    ? statusLabel[subscription.subscriptionStatus] || [
        subscription.subscriptionStatus,
        subscription.subscriptionStatus,
      ]
    : null;
  return (
    <AccountShell
      kicker="MY iBEX"
      titleMn={data?.user.fullName || "Миний iBeX"}
      titleEn={data?.user.fullName || "My iBeX"}
      introMn="Багц, урамшуулал болон iBeX eAM ажлын орчинд нэвтрэх мэдээллээ эндээс удирдана."
      introEn="Manage your plan, promotion and access to the iBeX eAM workspace here."
    >
      {loading ? (
        <AccountAlert type="notice">
          {t("Бүртгэлийг ачаалж байна…", "Loading your account…")}
        </AccountAlert>
      ) : null}
      {error ? <AccountAlert type="error">{error}</AccountAlert> : null}
      {message ? <AccountAlert type="success">{message}</AccountAlert> : null}
      {data ? (
        <>
          <nav
            className="my-ibex-tabs"
            aria-label={t("Миний iBeX цэс", "My iBeX navigation")}
          >
            <button
              type="button"
              className={tab === "overview" ? "active" : ""}
              onClick={() => go("overview")}
            >
              {t("Тойм", "Overview")}
            </button>
            <button
              type="button"
              className={tab === "package" ? "active" : ""}
              onClick={() => go("package")}
            >
              {t("Миний багц", "My plan")}
            </button>
            <button
              type="button"
              className={tab === "security" ? "active" : ""}
              onClick={() => go("security")}
            >
              {t("Бүртгэл ба аюулгүй байдал", "Account & security")}
            </button>
          </nav>
          {tab === "overview" ? (
            <section className="my-ibex-panel">
              <div className="my-ibex-overview-grid">
                <article>
                  <small>{t("Байгууллага", "Organization")}</small>
                  <strong>
                    {currentSubscription?.organizationName ||
                      t("Байгууллага сонгоогүй", "No organization selected")}
                  </strong>
                  <span>
                    {t("Эхний тенант админ", "First tenant administrator")}
                  </span>
                </article>
                <article>
                  <small>{t("Одоогийн багц", "Current plan")}</small>
                  <strong>{currentSubscription?.planName || "—"}</strong>
                  <span
                    className={
                      currentSubscription?.subscriptionStatus === "active"
                        ? "verified"
                        : "pending"
                    }
                  >
                    {currentSubscription
                      ? t(...(statusLabel[currentSubscription.subscriptionStatus] || [currentSubscription.subscriptionStatus, currentSubscription.subscriptionStatus]))
                      : t("Багц сонгоно уу", "Choose a plan")}
                  </span>
                </article>
                <article>
                  <small>{t("Хугацаа", "Term")}</small>
                  <strong>
                    {currentSubscription?.endsAt
                      ? `${remaining} ${t("хоног үлдсэн", "days remaining")}`
                      : "—"}
                  </strong>
                  <span>
                    {currentSubscription?.startsAt
                      ? `${dateText(currentSubscription.startsAt, locale)} — ${dateText(currentSubscription.endsAt, locale)}`
                      : t(
                          "Төлбөр баталгаажсаны дараа тогтооно",
                          "Set after payment confirmation",
                        )}
                  </span>
                </article>
              </div>
              <div className="my-ibex-workspace-card">
                <div>
                  <span>iBeX eAM</span>
                  <h2>{t("Ажлын орчин", "Operational workspace")}</h2>
                  <p>
                    {t(
                      "eAM-д багц, төлбөр, урамшууллын төлөв харагдахгүй. Зөвхөн таны эрхийн дагуух ажлын талбар нээгдэнэ.",
                      "eAM never shows plan, payment or promotion states. It opens only the operational workspace allowed by your entitlement.",
                    )}
                  </p>
                </div>
                {currentSubscription?.subscriptionStatus === "active" &&
                currentSubscription.coreWorkspaceUrl ? (
                  <a
                    className="account-primary-link"
                    href={currentSubscription.coreWorkspaceUrl}
                  >
                    {t("iBeX eAM нээх ↗", "Open iBeX eAM ↗")}
                  </a>
                ) : (
                  <button type="button" onClick={() => go("package")}>
                    {currentSubscription
                      ? t(
                          "Ажлын орчны төлөв харах",
                          "View workspace status",
                        )
                      : t("Багцын мэдээлэл", "Plan information")}
                  </button>
                )}
              </div>
              {currentSubscription?.promotion ? (
                <div className="my-ibex-promotion">
                  <small>{t("Авсан урамшуулал", "Applied promotion")}</small>
                  <strong>
                    {isEnglish
                      ? currentSubscription.promotion.nameEn ||
                        currentSubscription.promotion.textEn
                      : currentSubscription.promotion.nameMn ||
                        currentSubscription.promotion.textMn}
                  </strong>
                  <span>
                    {currentSubscription.promotion.bonusMonths
                      ? t(
                          `${currentSubscription.promotion.bonusMonths} сарын үнэгүй хугацаа`,
                          `${currentSubscription.promotion.bonusMonths} free month(s)`,
                        )
                      : t(
                          "Үнийн хөнгөлөлт тооцогдсон",
                          "Price discount applied",
                        )}
                  </span>
                </div>
              ) : null}
            </section>
          ) : null}
          {tab === "package" ? (
            <section className="my-ibex-panel my-package-panel">
              <div className="my-package-heading">
                <div>
                  <span>PLAN REQUEST</span>
                  <h2>{t("Миний багц", "My plan")}</h2>
                  <p>
                    {t(
                      "Энд баталсан сонголт Home Web дээр хадгалагдаж, төлбөр батлагдсаны дараа тенант нээх мэдээлэл iBeX eAM-д дамжина.",
                      "Your confirmed selection is retained in Home Web and is sent to iBeX eAM to create a tenant after payment confirmation.",
                    )}
                  </p>
                </div>
                {subscription ? (
                  <div className="my-package-status">
                    <strong>{t(status?.[0] || "", status?.[1] || "")}</strong>
                    <small>
                      {t("Хүсэлт", "Request")} ·{" "}
                      {dateText(subscription.createdAt, locale)}
                    </small>
                  </div>
                ) : null}
              </div>
              {subscription ? <>
                <div className="my-package-summary"><span>{subscription.planName}</span><strong>{money(subscription.finalAmountMnt, locale, isEnglish)}</strong><small>{subscription.durationMonths} {t("сар", "month(s)")} · {subscription.discountAmountMnt ? t("Урамшуулал тооцогдсон", "Promotion applied") : t("Стандарт үнэ", "Standard price")}</small></div>
                <div className="my-package-details">
                  <article><small>{t("Байгууллага", "Organization")}</small><strong>{subscription.organizationName}</strong><span>{t("Хүсэлт", "Request")} · {dateText(subscription.createdAt, locale)}</span></article>
                  <article><small>{t("Хугацаа", "Term")}</small><strong>{subscription.durationMonths} {t("сар", "month(s)")}</strong><span>{dateText(subscription.startsAt, locale)} — {dateText(subscription.endsAt, locale)}</span></article>
                  <article><small>{t("Төлбөр", "Payment")}</small><strong>{t(statusLabel[subscription.paymentStatus]?.[0] || subscription.paymentStatus, statusLabel[subscription.paymentStatus]?.[1] || subscription.paymentStatus)}</strong><span>{t("Суурь дүн", "Base amount")}: {money(subscription.baseAmountMnt, locale, isEnglish)} · {t("Хөнгөлөлт", "Discount")}: {money(subscription.discountAmountMnt, locale, isEnglish)}</span></article>
                  <article><small>iBeX eAM</small><strong>{t(statusLabel[subscription.subscriptionStatus]?.[0] || subscription.subscriptionStatus, statusLabel[subscription.subscriptionStatus]?.[1] || subscription.subscriptionStatus)}</strong><span>{t(...({ pending: ["Бэлтгэж байна", "Preparing"], accepted: ["Бэлэн", "Ready"], failed: ["Дэмжлэгийн баг шалгаж байна", "Our support team is checking"], pending_connection: ["Холболт хүлээгдэж байна", "Awaiting connection"], not_requested: ["Хүсэлт үүсээгүй", "Not requested"] } as Record<string, [string, string]>)[subscription.provisioningStatus] || ["Төлөв шинэчлэгдэж байна", "Status is being updated"])}</span></article>
                  <article className="my-package-detail-wide"><small>{t("Багцын хязгаар ба модуль", "Plan limits and modules")}</small><strong>{t("Хэрэглэгч", "Users")}: {subscription.plan?.users ?? "—"} · {t("Хөрөнгө", "Assets")}: {subscription.plan?.assets ?? "—"}</strong><span>{subscription.plan?.assignedModules?.length ? subscription.plan.assignedModules.map(id => { const feature = features.find((item: { id: string }) => item.id === id); return feature ? (isEnglish ? feature.en : feature.mn) : t("Нэмэлт боломж", "Additional feature"); }).join(" · ") : t("Модулийн мэдээлэл хараахан ороогүй", "Module details are not available yet")}</span></article>
                  <article className="my-package-detail-wide"><small>{t("Авсан урамшуулал", "Applied promotion")}</small><strong>{subscription.promotion ? (isEnglish ? subscription.promotion.nameEn || subscription.promotion.textEn : subscription.promotion.nameMn || subscription.promotion.textMn) : t("Урамшуулалгүй", "No promotion")}</strong><span>{subscription.promotion?.bonusMonths ? t(`${subscription.promotion.bonusMonths} сарын үнэгүй хугацаа`, `${subscription.promotion.bonusMonths} free month(s)`) : subscription.discountAmountMnt ? t("Үнийн хөнгөлөлт тооцогдсон", "Price discount applied") : t("Стандарт нөхцөл", "Standard terms")}</span></article>
                </div>
                <p className="my-package-boundary">{t("Энэ хэсэг нь сонгосон багцын мэдээллийг зөвхөн харуулна. Багцын шинэ сонголтыг Үнэ ба багц хэсгээс хийнэ.", "This area only displays the selected plan. Make a new plan selection from Pricing.")}</p>
              </> : <div className="my-package-empty"><strong>{t("Багц сонголт байхгүй", "No plan selected")}</strong></div>}
            </section>
          ) : null}
          {tab === "security" ? (
            <section className="my-ibex-panel my-profile-panel">
              <div className="my-profile-heading">
                <div>
                  <span>PROFILE</span>
                  <h2>
                    {t("Профайл ба аюулгүй байдал", "Profile & security")}
                  </h2>
                  <p>
                    {t(
                      "Мэдээллийн бүрдэлт болон баталгаажуулалт нь тусдаа төлөвөөр хянагдана.",
                      "Profile completeness and verification are tracked as separate states.",
                    )}
                  </p>
                </div>
                <div className="profile-completion">
                  <strong>{data.user.profile.percentage}%</strong>
                  <span>{t("мэдээлэл бүрдсэн", "profile complete")}</span>
                  <small>
                    {data.user.profile.missing.length
                      ? t(
                          `${data.user.profile.missing.length} мэдээлэл дутуу`,
                          `${data.user.profile.missing.length} item(s) remaining`,
                        )
                      : t("Бүрэн", "Complete")}
                  </small>
                </div>
              </div>
              <div
                className="profile-completion-track"
                aria-label={t("Профайлын бүрдэлт", "Profile completeness")}
              >
                <span style={{ width: `${data.user.profile.percentage}%` }} />
              </div>
              <div className="my-profile-grid">
                <article className="profile-photo-card">
                  <div className="profile-photo-preview">
                    {data.user.profile.profileImageUrl ? (
                      <img
                        src={data.user.profile.profileImageUrl}
                        alt={t("Профайлын зураг", "Profile photo")}
                      />
                    ) : (
                      <span>
                        {data.user.fullName.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div>
                    <small>{t("Профайлын зураг", "Profile photo")}</small>
                    <strong>
                      {data.user.profile.hasProfileImage
                        ? t("Зураг оруулсан", "Photo uploaded")
                        : t("Зураг оруулаагүй", "No photo uploaded")}
                    </strong>
                    <p>
                      {t(
                        "JPEG, PNG эсвэл WebP · 2MB хүртэл",
                        "JPEG, PNG or WebP · up to 2MB",
                      )}
                    </p>
                    <label className="profile-file-picker">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(event) =>
                          setProfileFile(event.target.files?.[0] || null)
                        }
                      />
                      {profileFile
                        ? profileFile.name
                        : t("Зураг сонгох", "Choose photo")}
                    </label>
                    <div className="profile-photo-actions">
                      <button
                        type="button"
                        disabled={!profileFile || working}
                        onClick={uploadProfileImage}
                      >
                        {t("Зураг хадгалах", "Save photo")}
                      </button>
                      {data.user.profile.hasProfileImage ? (
                        <button
                          type="button"
                          className="profile-muted-action"
                          disabled={working}
                          onClick={removeProfileImage}
                        >
                          {t("Устгах", "Remove")}
                        </button>
                      ) : null}
                    </div>
                  </div>
                </article>
                <form
                  className="account-form profile-edit-form"
                  onSubmit={saveProfile}
                >
                  <label>
                    {t("Нэр", "Full name")}
                    <input
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                      required
                      minLength={2}
                      maxLength={160}
                    />
                  </label>
                  <label>
                    {t("И-мэйл", "Email")}
                    <input
                      value={data.user.email}
                      readOnly
                      aria-readonly="true"
                    />
                  </label>
                  <label>
                    {t("Утас", "Phone")}
                    <input
                      value={data.user.phoneE164}
                      readOnly
                      aria-readonly="true"
                    />
                  </label>
                  <label>
                    {t("Хэл", "Language")}
                    <input
                      value={lang === "en" ? "English" : "Монгол"}
                      readOnly
                      aria-readonly="true"
                    />
                  </label>
                  <button
                    className="account-submit"
                    type="submit"
                    disabled={working}
                  >
                    {t("Профайл хадгалах", "Save profile")}
                  </button>
                </form>
              </div>
              <div className="verification-summary-grid">
                <article>
                  <small>
                    {t("И-мэйл баталгаажуулалт", "Email verification")}
                  </small>
                  <strong>{data.user.email}</strong>
                  <span
                    className={
                      data.user.verification.emailComplete
                        ? "verified"
                        : "pending"
                    }
                  >
                    {data.user.verification.emailRequired
                      ? data.user.verification.emailComplete
                        ? t("Баталгаажсан", "Verified")
                        : t(
                            "Баталгаажуулалт хүлээж байна",
                            "Verification pending",
                          )
                      : t("Систем шаардахгүй", "Not required by system")}
                  </span>
                </article>
                <article>
                  <small>
                    {t("Утас баталгаажуулалт", "Phone verification")}
                  </small>
                  <strong>{data.user.phoneE164}</strong>
                  <span
                    className={
                      data.user.verification.phoneComplete
                        ? "verified"
                        : "pending"
                    }
                  >
                    {data.user.verification.phoneRequired
                      ? data.user.verification.phoneComplete
                        ? t("Баталгаажсан", "Verified")
                        : t("SMS код шаардлагатай", "SMS code required")
                      : t("Систем шаардахгүй", "Not required by system")}
                  </span>
                  {data.user.verification.phoneRequired &&
                  !data.user.verification.phoneComplete ? (
                    <div className="phone-verification-actions">
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => phoneVerification("send")}
                      >
                        {t("SMS код илгээх", "Send SMS code")}
                      </button>
                      <input
                        inputMode="numeric"
                        maxLength={6}
                        value={phoneCode}
                        onChange={(event) =>
                          setPhoneCode(
                            event.target.value.replace(/\D/g, "").slice(0, 6),
                          )
                        }
                        placeholder={t("6 оронтой код", "6-digit code")}
                      />
                      <button
                        type="button"
                        disabled={working || phoneCode.length !== 6}
                        onClick={() => phoneVerification("verify")}
                      >
                        {t("Баталгаажуулах", "Verify")}
                      </button>
                    </div>
                  ) : null}
                </article>
                <article>
                  <small>{t("Веб эрх", "Website access")}</small>
                  <strong>
                    {data.user.accountStatus === "active"
                      ? t("Идэвхтэй", "Active")
                      : t(
                          "Баталгаажуулалт хүлээж байна",
                          "Verification pending",
                        )}
                  </strong>
                  <span>
                    {data.user.accountStatus === "active"
                      ? t(
                          "Багц сонгож үргэлжлүүлж болно",
                          "You can continue to plan selection",
                        )
                      : t(
                          "Шаардлагатай баталгаажуулалт дууссаны дараа багц сонгоно",
                          "Plan selection opens after required verification",
                        )}
                  </span>
                </article>
              </div>
              <div className="account-actions">
                <button
                  type="button"
                  className="account-primary-link"
                  onClick={logout}
                >
                  {t("Гарах", "Sign out")}
                </button>
                <Link href="/">{t("Нүүр хуудас", "Home")}</Link>
                <button
                  type="button"
                  className="account-danger-link"
                  onClick={requestDeletion}
                >
                  {t("Бүртгэл устгах хүсэлт", "Request account deletion")}
                </button>
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </AccountShell>
  );
}
