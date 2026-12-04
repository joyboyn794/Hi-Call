# Hi call

> Persian (RTL) chat, voice/video calls and meeting links for friends — React + Node.js + SQLite + WebRTC.
> Accounts, direct & group chats, file sharing, realtime messages, calls with screen sharing. MIT licensed.

پلتفرم چت و جلسه برای دوستان — فارسی و راست‌چین.

## امکانات
- ثبت‌نام و ورود (رمز با bcrypt هش می‌شود)
- گفتگوی دو نفره و گروهی، ذخیره پیام‌ها در پایگاه داده SQLite
- پیام لحظه‌ای با WebSocket، وضعیت آنلاین، «در حال نوشتن»، تیک خوانده‌شدن، پیام خوانده‌نشده
- ارسال فایل و عکس (تا ۱۵ مگابایت)
- تماس صوتی و تصویری، لینک جلسه (تا ۸ نفر) و اشتراک صفحه با WebRTC
- اعلان مرورگر

## اجرا روی کامپیوتر
Node.js نسخه ۱۸ یا بالاتر لازم است.
```bash
npm install
npm run server      # سرور روی http://localhost:3001
npm run dev         # در ترمینال دوم؛ رابط روی http://localhost:5173
```
یا یک‌جا مثل نسخه آنلاین:
```bash
npm run build && npm start     # http://localhost:3001
```
برای امتحان تماس، دو مرورگر (یا یکی عادی و یکی ناشناس) با دو حساب مختلف باز کن.

## آنلاین کردن
سایت حالا سرور دارد؛ پس باید جایی اجرا شود که Node.js و **دیسک دائمی** داشته باشد (وگرنه با هر دیپلوی، حساب‌ها و پیام‌ها پاک می‌شوند).
1. **سرور (VPS)** یا Render / Railway / Fly.io: فایل `Dockerfile` آماده است. پوشه `/data` را به دیسک دائمی وصل کن. فایل `render.yaml` برای Render آماده است.
2. **HTTPS الزامی است.** مرورگر بدون HTTPS اجازه میکروفون و دوربین نمی‌دهد (جز روی localhost). Render، Railway و Fly خودشان HTTPS می‌دهند؛ روی VPS از Caddy یا nginx + Let's Encrypt استفاده کن.
3. **WebSocket** باید پشت پروکسی فعال باشد (در Caddy خودکار است).

## تنظیمات (متغیرهای محیطی)
| نام | کاربرد |
|---|---|
| `PORT` | پورت سرور (پیش‌فرض ۳۰۰۱) |
| `DATA_DIR` | محل پایگاه داده و فایل‌ها (پیش‌فرض `./data`) |
| `JWT_SECRET` | کلید توکن ورود؛ اگر نگذاری خودکار ساخته و در پایگاه داده نگه داشته می‌شود |
| `STUN_URLS` | آدرس‌های STUN، با کاما جدا شوند |
| `TURN_URL`, `TURN_USER`, `TURN_PASS` | سرور TURN برای تماس |

## نکته مهم درباره تماس
تماس‌ها مستقیم بین مرورگرها برقرار می‌شوند (peer-to-peer). اگر اینترنت یکی از طرفین محدود باشد یا پشت NAT سخت باشد، بدون سرور **TURN** وصل نمی‌شود. برای اطمینان یک TURN بگیر (مثلاً coturn روی همان VPS یا سرویس‌هایی مثل Metered/Twilio) و سه متغیر `TURN_*` را تنظیم کن. جلسه‌های بزرگ‌تر از حدود ۶ نفر بهتر است با سرویس SFU مثل LiveKit اجرا شوند.

## ساختار
- `server/` — API، WebSocket و سیگنالینگ تماس (Express + ws + SQLite)
- `src/` — رابط کاربری React

## مجوز
MIT — فایل `LICENSE`.
