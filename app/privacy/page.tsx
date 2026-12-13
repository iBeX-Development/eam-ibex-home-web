"use client";

import Link from "next/link";
import { useSiteLanguage } from "../lib/use-site-language";

export default function PrivacyPage() {
  const { t } = useSiteLanguage();
  return <main className="policy-page"><article>
    <Link href="/register">← {t("Бүртгэл рүү буцах", "Back to registration")}</Link>
    <span>iBeX WEBSITE ACCOUNT • 2026-09-v2</span>
    <h1>{t("Нууцлалын бодлого", "Privacy policy")}</h1>
    <p>{t("iBeX веб бүртгэл нь хэрэглэгчийн нэр, и-мэйл, гар утас, хэлний сонголт, зөвшөөрлийн түүх, баталгаажуулалт болон аюулгүй байдлын төлөвийг боловсруулна.", "The iBeX website account processes the user's name, email, mobile number, language preference, consent history, verification and security status.")}</p>
    <h2>{t("Ашиглах зорилго", "Purposes")}</h2>
    <p>{t("Мэдээллийг хэрэглэгчийг таних, и-мэйл баталгаажуулах, нууц үг сэргээх, аюулгүй байдлыг хамгаалах, хэрэглэгчийн зөвшөөрсөн мэдээллийг хүргэхэд ашиглана.", "Information is used to identify users, verify email, recover passwords, protect security and deliver information the user has consented to receive.")}</p>
    <h2>{t("Нууц үг ба баталгаажуулах код", "Passwords and verification codes")}</h2>
    <p>{t("Нууц үгийг буцаан унших боломжгүй хамгаалалттай hash хэлбэрээр хадгална. Баталгаажуулах болон сэргээх холбоос нэг удаагийн, хугацаатай бөгөөд эх утгаар хадгалагдахгүй.", "Passwords are stored as non-reversible secure hashes. Verification and recovery links are single-use and time-limited, and their original values are not stored.")}</p>
    <h2>{t("Утас ба SMS", "Phone and SMS")}</h2>
    <p>{t("Гар утсыг олон улсын E.164 хэлбэрээр хадгална. Баталгаажуулалтын тохиргоогоор шаардлагатай үед SMS код илгээнэ. Үйлчилгээний SMS болон маркетингийн SMS зөвшөөрлийг тусад нь удирдана.", "Mobile numbers are stored in international E.164 format. When required by the verification settings, an SMS code is sent. Service and marketing SMS consents are managed separately.")}</p>
    <h2>{t("Маркетингийн зөвшөөрөл", "Marketing consent")}</h2>
    <p>{t("Маркетингийн мэдээллийг хэрэглэгчийн сонгосон сувгаар зөвшөөрлийн дагуу хүргэнэ. Хэрэглэгч зөвшөөрлөө цуцлах боломжтой.", "Marketing communications follow the user’s consent for the selected channels. Users may withdraw consent.")}</p>
    <h2>{t("Хадгалалт ба хүсэлт", "Retention and requests")}</h2>
    <p>{t("Бүртгэл устгах хүсэлт гаргасны дараа бүртгэлийн өгөгдөл болон профайлын зураг 30 хоногийн хүлээлгийн дараах цэвэрлэгээгээр устгагдана. Мэдээлэлтэй холбоотой хүсэлтийг privacy@ibex.mn эсвэл admin@ibex.mn хаягаар гаргана.", "Account data and the profile photo are deleted by cleanup after the 30-day waiting period. Data requests may be sent to privacy@ibex.mn or admin@ibex.mn.")}</p>
    <p className="policy-note">{t("Нийтэд нээхийн өмнө энэхүү баримт бичгийг эрх зүйн хяналтаар баталгаажуулна.", "This document must complete legal review before public launch.")}</p>
  </article></main>;
}
