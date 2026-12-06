import React from "react";
import { LogOut, ShieldCheck, Smartphone } from "lucide-react";

export default function OfflineHome({ user, onLogout }) {
  return <main dir="rtl" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24, background: "radial-gradient(ellipse at top, #202d48 0%, #0b1020 65%)", color: "#f4f6ff", fontFamily: "Vazirmatn, sans-serif" }}>
    <section style={{ width: "min(100%, 440px)", padding: 28, borderRadius: 24, background: "rgba(22,30,50,.94)", border: "1px solid rgba(255,255,255,.1)", boxShadow: "0 24px 80px #0006", textAlign: "center" }}>
      <div style={{ width: 64, height: 64, borderRadius: 20, margin: "0 auto 16px", display: "grid", placeItems: "center", background: "linear-gradient(135deg,#6c7cff,#8b5cf6)", fontSize: 30, fontWeight: 800 }}>H</div>
      <h1 style={{ margin: "0 0 8px" }}>خوش اومدی، {user.name}</h1>
      <p style={{ color: "#aab5cc", margin: "0 0 24px" }}>@{user.username}</p>
      <div style={{ padding: 16, borderRadius: 16, background: "#121b2e", textAlign: "right", lineHeight: 1.9 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#8ee0bd", fontWeight: 700 }}><ShieldCheck size={19}/> حساب آفلاین ساخته شد</div>
        <p style={{ margin: "8px 0 0", color: "#c4cde0", fontSize: 14 }}>اطلاعات حساب روی همین گوشی ذخیره شده و برای ورود به اینترنت نیاز نداری.</p>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, margin: "18px 0", color: "#9eabc4", fontSize: 13 }}><Smartphone size={17}/> این حساب با دستگاه‌های دیگر همگام نمی‌شود.</div>
      <button onClick={onLogout} style={{ width: "100%", border: 0, borderRadius: 12, padding: 13, background: "#303b54", color: "white", font: "inherit", fontWeight: 700, display: "flex", justifyContent: "center", alignItems: "center", gap: 8 }}><LogOut size={18}/> خروج از حساب</button>
    </section>
  </main>;
}
