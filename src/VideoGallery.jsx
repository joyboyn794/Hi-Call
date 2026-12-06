import React, { useEffect, useRef, useState } from "react";
import { api, getToken } from "./api.js";
import { Upload, Video, Trash2, RefreshCw, Film } from "lucide-react";

const sizeLabel = n => n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + " مگابایت" : Math.max(1, Math.round(n / 1024)) + " کیلوبایت";
const dateLabel = n => new Date(n).toLocaleString("fa-IR", { dateStyle: "medium", timeStyle: "short" });

export default function VideoGallery({ user, notify }) {
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef(null);

  async function load() {
    try {
      const data = await api("/community/videos");
      setVideos(data.videos || []);
    } catch (e) { notify(e.message || "دریافت ویدیوها ممکن نشد."); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("video/")) return notify("لطفاً یک فایل ویدیویی انتخاب کن.");
    if (file.size > 200 * 1024 * 1024) return notify("حجم هر ویدیو حداکثر ۲۰۰ مگابایت است.");
    const allowed = ["video/mp4", "video/webm", "video/quicktime", "video/ogg", "video/x-matroska"];
    if (!allowed.includes(file.type)) return notify("فرمت مجاز: MP4، WebM، MOV، OGG یا MKV.");
    setUploading(true);
    try {
      const query = new URLSearchParams({ name: file.name, mime: file.type });
      const data = await api("/community/videos/upload?" + query.toString(), { method: "POST", raw: file });
      setVideos(list => [data.video, ...list]);
      notify("ویدیو با موفقیت برای همه منتشر شد.");
    } catch (err) { notify(err.message || "آپلود ویدیو انجام نشد."); }
    finally { setUploading(false); }
  }

  async function remove(video) {
    if (!window.confirm("این ویدیو برای همه حذف شود؟")) return;
    try {
      await api("/community/videos/" + video.id, { method: "DELETE" });
      setVideos(list => list.filter(v => v.id !== video.id));
      notify("ویدیو حذف شد.");
    } catch (e) { notify(e.message || "حذف ویدیو انجام نشد."); }
  }

  return <section className="video-gallery">
    <div className="video-gallery-head">
      <div><span className="video-gallery-kicker"><Film size={14}/> FRIENDS SPACE · MEDIA</span><h1>گالری ویدیوها</h1><p>ویدیوهایت را با همه دوستان به اشتراک بگذار.</p></div>
      <div className="video-gallery-actions">
        <button className="video-gallery-refresh" onClick={load} title="بارگذاری دوباره"><RefreshCw size={16}/></button>
        <button className="primary-btn" onClick={() => inputRef.current?.click()} disabled={uploading}><Upload size={17}/>{uploading ? "در حال آپلود..." : "آپلود ویدیو"}</button>
        <input ref={inputRef} type="file" accept="video/mp4,video/webm,video/quicktime,video/ogg,video/x-matroska" hidden onChange={upload}/>
      </div>
    </div>
    <div className="video-gallery-note">همه اعضای Hi-Call می‌توانند ویدیوها را ببینند و ویدیوی خودشان را اضافه کنند. حداکثر حجم هر فایل ۲۰۰ مگابایت است.</div>
    {loading ? <div className="video-gallery-empty">در حال دریافت ویدیوها...</div> : videos.length ? <div className="video-gallery-grid">
      {videos.map(video => <article className="video-gallery-card" key={video.id}>
        <video controls preload="metadata" src={"/api/community/videos/" + video.id + "/file?t=" + encodeURIComponent(getToken())}/>
        <div className="video-gallery-meta"><div><b title={video.name}>{video.name}</b><span>ارسال توسط {video.uploaderName} · {dateLabel(video.createdAt)} · {sizeLabel(video.size)}</span></div>
          {video.uploaderId === user.id && <button className="video-gallery-delete" onClick={() => remove(video)} title="حذف ویدیو"><Trash2 size={16}/></button>}
        </div>
      </article>)}
    </div> : <div className="video-gallery-empty"><span><Video size={30}/></span><h2>هنوز ویدیویی آپلود نشده</h2><p>اولین ویدیو را اضافه کن تا همه دوستان بتوانند تماشایش کنند.</p><button className="primary-btn" onClick={() => inputRef.current?.click()}><Upload size={16}/> آپلود اولین ویدیو</button></div>}
  </section>;
}
