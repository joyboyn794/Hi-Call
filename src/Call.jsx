import React, { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Video, VideoOff, MonitorUp, PhoneOff, Copy, Users } from "lucide-react";
import { meetLink } from "./api.js";

const colors = ["mint", "purple", "orange", "blue"];

function Tile({ stream, name, muted, video, label, mirror, id }) {
  const ref = useRef(null);
  const audioRef = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== (stream || null)) {
      el.srcObject = stream || null;
      el.play && el.play().catch(() => {});
    }
    const audio = audioRef.current;
    if (audio && audio.srcObject !== (stream || null)) {
      audio.srcObject = stream || null;
      audio.play && audio.play().catch(() => {});
    }
  }, [stream]);
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = !!muted;
  }, [muted]);
  return <div className="tile">
    <video ref={ref} autoPlay playsInline muted className={(mirror ? "mirror " : "") + (video ? "" : "hidden")} />
    <audio ref={audioRef} autoPlay playsInline muted={!!muted} />
    {!video && <div className="tile-avatar"><div className={`avatar ${colors[(id || 0) % 4]}`}>{(name || "؟").slice(0, 1)}</div></div>}
    <div className="tile-name">{name}{label}</div>
  </div>;
}

export default function Call({ socket, user, code, wantVideo, title, ice, onLeave, embedded = false }) {
  const [peers, setPeers] = useState({});          // peerId -> {user, stream, state}
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(false);
  const [screen, setScreen] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [secs, setSecs] = useState(0);
  const R = useRef({ pcs: {}, mic: null, cam: null, screen: null, queued: {}, myId: null, joined: false, hadPeer: false, left: false, generation: 0 });

  const stateNow = () => {
    const r = R.current;
    return { video: !!(r.screen || r.cam), audio: !!(r.mic && r.mic.enabled), screen: !!r.screen };
  };
  const videoTrack = () => R.current.screen || R.current.cam || null;
  const sendSignal = (to, data) => socket.send({ t: "signal", to, data });
  const broadcastState = () => Object.keys(R.current.pcs).forEach(id => sendSignal(id, { type: "state", state: stateNow() }));
  const rebuildLocal = () => {
    const r = R.current;
    const tracks = [r.mic, r.screen || r.cam].filter(Boolean);
    setLocalStream(tracks.length ? new MediaStream(tracks) : null);
  };
  const setPeer = (id, patch) => setPeers(p => ({ ...p, [id]: { user: {}, stream: null, state: { video: false, audio: true }, ...p[id], ...patch } }));

  function attachLocal(pc) {
    pc.getTransceivers().forEach(t => {
      const kind = t.receiver.track.kind;
      const track = kind === "audio" ? R.current.mic : videoTrack();
      t.direction = "sendrecv";
      t.sender.replaceTrack(track).catch(() => {});
    });
  }

  function makePc(peerId, initiator) {
    const r = R.current;
    const pc = new RTCPeerConnection({ iceServers: ice });
    r.pcs[peerId] = pc; r.queued[peerId] = [];
    if (initiator) { pc.addTransceiver("audio", { direction: "sendrecv" }); pc.addTransceiver("video", { direction: "sendrecv" }); attachLocal(pc); }
    const stream = new MediaStream();
    pc.ontrack = e => { stream.addTrack(e.track); setPeer(peerId, { stream }); };
    pc.onicecandidate = e => e.candidate && sendSignal(peerId, { type: "candidate", candidate: e.candidate });
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") pc.restartIce && pc.restartIce(); };
    return pc;
  }

  async function flushQueue(peerId) {
    const pc = R.current.pcs[peerId]; const q = R.current.queued[peerId] || [];
    R.current.queued[peerId] = [];
    for (const c of q) { try { await pc.addIceCandidate(c); } catch { /* stale candidate */ } }
  }

  function dropPeer(peerId) {
    const r = R.current;
    r.pcs[peerId] && r.pcs[peerId].close();
    delete r.pcs[peerId]; delete r.queued[peerId];
    setPeers(p => { const n = { ...p }; delete n[peerId]; return n; });
  }

  async function onSignal(from, d) {
    const r = R.current;
    if (d.type === "state") return setPeer(from, { state: d.state });
    if (d.type === "offer") {
      const pc = r.pcs[from] || makePc(from, false);
      await pc.setRemoteDescription(d.sdp);
      attachLocal(pc);
      await pc.setLocalDescription(await pc.createAnswer());
      sendSignal(from, { type: "answer", sdp: pc.localDescription });
      flushQueue(from); sendSignal(from, { type: "state", state: stateNow() });
    } else if (d.type === "answer") {
      const pc = r.pcs[from]; if (!pc) return;
      await pc.setRemoteDescription(d.sdp);
      flushQueue(from); sendSignal(from, { type: "state", state: stateNow() });
    } else if (d.type === "candidate") {
      const pc = r.pcs[from]; if (!pc) return;
      if (pc.remoteDescription) { try { await pc.addIceCandidate(d.candidate); } catch { /* ignore */ } }
      else (r.queued[from] ||= []).push(d.candidate);
    }
  }

  async function call(peerId) {
    const pc = makePc(peerId, true);
    await pc.setLocalDescription(await pc.createOffer());
    sendSignal(peerId, { type: "offer", sdp: pc.localDescription });
  }

  function closeAll() {
    const r = R.current;
    Object.keys(r.pcs).forEach(id => r.pcs[id].close());
    r.pcs = {}; r.queued = {};
    setPeers({});
  }

  useEffect(() => {
    const r = R.current;
    const generation = ++r.generation;
    r.left = false;
    let off;
    (async () => {
      // 1) local media (mic first; camera only when requested). Failing is OK: you can still listen.
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (r.left || generation !== r.generation) { s.getTracks().forEach(t => t.stop()); return; }
        r.mic = s.getAudioTracks()[0];
      } catch { setError("دسترسی به میکروفون ممکن نشد؛ فقط می‌توانی بشنوی."); setMic(false); }
      if (wantVideo) await startCam(true);
      if (r.left || generation !== r.generation) { [r.mic, r.cam].forEach(t => t && t.stop()); return; }
      rebuildLocal();
      // 2) signalling
      off = socket.on(async ev => {
        if (ev.t === "_open" && r.joined) { closeAll(); socket.send({ t: "room-join", code }); }
        if (ev.t === "room-peers" && ev.code === code) {
          r.myId = ev.you;
          ev.peers.forEach(p => setPeer(p.peerId, { user: p.user }));
          if (ev.peers.length) r.hadPeer = true;
          for (const p of ev.peers) await call(p.peerId);
        }
        if (ev.t === "room-peer-joined" && ev.code === code) { r.hadPeer = true; setPeer(ev.peerId, { user: ev.user }); }
        if (ev.t === "room-peer-left" && ev.code === code) dropPeer(ev.peerId);
        if (ev.t === "room-full") { setError("ظرفیت این جلسه پر است (حداکثر ۸ نفر)."); }
        if (ev.t === "signal") { try { await onSignal(ev.from, ev.data); } catch (e) { console.warn("signal", e); } }
      });
      r.joined = true;
      socket.send({ t: "room-join", code });
    })();
    const timer = setInterval(() => setSecs(s => s + 1), 1000);
    return () => {
      clearInterval(timer); off && off();
      if (generation === r.generation) {
        r.left = true; r.generation++;
        socket.send({ t: "room-leave" });
        closeAll();
        [r.mic, r.cam, r.screen].forEach(t => t && t.stop());
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function replaceVideoEverywhere() {
    const track = videoTrack();
    Object.values(R.current.pcs).forEach(pc => pc.getTransceivers().forEach(t => t.receiver.track.kind === "video" && t.sender.replaceTrack(track).catch(() => {})));
    rebuildLocal(); broadcastState();
  }

  async function startCam(initial) {
    const r = R.current;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      r.cam = s.getVideoTracks()[0]; setCam(true);
      if (!initial) replaceVideoEverywhere();
    } catch { setError("دسترسی به دوربین ممکن نشد."); setCam(false); }
  }
  function stopCam() { const r = R.current; r.cam && r.cam.stop(); r.cam = null; setCam(false); replaceVideoEverywhere(); }
  const toggleCam = () => (R.current.cam ? stopCam() : startCam(false));

  function toggleMic() {
    const r = R.current; if (!r.mic) return;
    r.mic.enabled = !r.mic.enabled; setMic(r.mic.enabled); broadcastState();
  }

  async function toggleScreen() {
    const r = R.current;
    if (r.screen) { r.screen.stop(); r.screen = null; setScreen(false); return replaceVideoEverywhere(); }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true });
      r.screen = s.getVideoTracks()[0]; setScreen(true);
      r.screen.onended = () => { r.screen = null; setScreen(false); replaceVideoEverywhere(); };
      replaceVideoEverywhere();
    } catch { /* user cancelled the picker */ }
  }

  async function copy() {
    const link = meetLink(code);
    try { await navigator.clipboard.writeText(link); }
    catch { const t = document.createElement("textarea"); t.value = link; document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t); }
    setCopied(true); setTimeout(() => setCopied(false), 1800);
  }

  const ids = Object.keys(peers);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0"), ss = String(secs % 60).padStart(2, "0");
  const canScreen = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/Android|iPhone|iPad/i.test(navigator.userAgent);
  const n = ids.length + 1;

  return <div className={`call-overlay${embedded ? " call-embedded" : ""}`}>
    <div className="call-top">
      <div><b>{title}</b><span><Users size={14} /> {(n).toLocaleString("fa-IR")} نفر · {mm}:{ss}</span></div>
      {!embedded && <button className="call-copy" onClick={copy}><Copy size={15} /> {copied ? "کپی شد" : "کپی لینک جلسه"}</button>}
    </div>
    {error && <div className="call-error">{error}</div>}
    <div className={`call-grid n${Math.min(n, 9)}`}>
      <Tile stream={localStream} muted mirror={!screen} video={!!localStream && localStream.getVideoTracks().length > 0} name={user.name} label=" (تو)" id={user.id} />
      {ids.map(id => <Tile key={id} stream={peers[id].stream} video={peers[id].state.video} name={peers[id].user.name || "…"} label={peers[id].state.audio ? "" : " 🔇"} id={peers[id].user.id} />)}
    </div>
    {!ids.length && <div className="call-wait">منتظر پیوستن بقیه…</div>}
    <div className="call-bar">
      <button className={mic ? "" : "off"} onClick={toggleMic} title="میکروفون">{mic ? <Mic size={21} /> : <MicOff size={21} />}</button>
      {!embedded && <><button className={cam ? "" : "off"} onClick={toggleCam} title="دوربین">{cam ? <Video size={21} /> : <VideoOff size={21} />}</button>
      {canScreen && <button className={screen ? "on" : ""} onClick={toggleScreen} title="اشتراک صفحه"><MonitorUp size={21} /></button>}</>}
      <button className="hang" onClick={() => onLeave({ alone: !R.current.hadPeer })} title="پایان"><PhoneOff size={21} /></button>
    </div>
  </div>;
}
