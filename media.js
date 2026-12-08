// Both ends reserve the same four media sections throughout the call. Replacing
// a track never changes which participant or video surface receives it.
const slots = [
  { key: "mic", kind: "audio", group: "camera" },
  { key: "camera", kind: "video", group: "camera" },
  { key: "display", kind: "video", group: "screen" },
  { key: "displayAudio", kind: "audio", group: "screen" },
];

export class MediaRoom {
  constructor({ self, iceServers, sendSignal, onMedia, onSpeaking, onError }) {
    Object.assign(this, { self, iceServers, sendSignal, onMedia, onSpeaking, onError });
    this.peers = new Map();
    this.tracks = { mic: null, camera: null, display: null, displayAudio: null };
    this.meters = new Map();
    this.closed = false;
    // Create in the join gesture when possible (mobile autoplay policies).
    const Context = window.AudioContext || window.webkitAudioContext;
    try { this.audio = Context ? new Context() : null; } catch { this.audio = null; }
    this.resumeAudio = () => this.audio?.resume().catch(() => {});
    document.addEventListener("pointerdown", this.resumeAudio);
    this.resumeAudio();
    this.meterTimer = setInterval(() => this.measure(), 140);
  }

  measure() {
    for (const [id, meter] of this.meters) {
      meter.analyser.getByteTimeDomainData(meter.samples);
      let power = 0;
      for (const sample of meter.samples) power += ((sample - 128) / 128) ** 2;
      if (power / meter.samples.length > 0.00016) meter.last = performance.now();
      const active = performance.now() - meter.last < 360;
      if (active !== meter.active) {
        meter.active = active;
        this.onSpeaking?.(id, active);
      }
    }
  }

  meter(id, track) {
    const old = this.meters.get(id);
    if (old && old.track === track) return;
    if (old) {
      old.source.disconnect();
      old.analyser.disconnect();
      this.meters.delete(id);
      if (old.active) this.onSpeaking?.(id, false);
    }
    if (!track || !this.audio) return;
    try {
      const source = this.audio.createMediaStreamSource(new MediaStream([track]));
      const analyser = this.audio.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      this.meters.set(id, { source, analyser, track, samples: new Uint8Array(512), last: -Infinity, active: false });
    } catch { /* An ended track has no audio level. */ }
  }

  enqueue(peer, operation) {
    const done = peer.queue.then(() => {
      if (!peer.closed) return operation();
    });
    peer.queue = done.catch(() => {});
    return done;
  }

  report(peer, error) {
    if (!this.closed && !peer.closed) this.onError?.(error.message || String(error));
  }

  create(id) {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const peer = {
      id, pc, offerer: this.self < id, pendingIce: [], queue: Promise.resolve(),
      streams: { camera: new MediaStream(), screen: new MediaStream() },
      restartTimer: null, closed: false,
    };
    this.peers.set(id, peer);
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && !peer.closed) {
        Promise.resolve(this.sendSignal(id, { candidate: candidate.toJSON() })).catch(err => this.report(peer, err));
      }
    };
    pc.ontrack = event => {
      const index = pc.getTransceivers().indexOf(event.transceiver);
      const slot = slots[index];
      if (!slot) return;
      const stream = peer.streams[slot.group];
      for (const old of stream.getTracks()) {
        if (old.kind === event.track.kind) stream.removeTrack(old);
      }
      stream.addTrack(event.track);
      if (slot.key === "mic") this.meter(id, event.track);
      this.onMedia?.(id, peer.streams);
    };
    pc.oniceconnectionstatechange = () => {
      clearTimeout(peer.restartTimer);
      if (!["failed", "disconnected"].includes(pc.iceConnectionState)) return;
      peer.restartTimer = setTimeout(() => {
        if (peer.closed) return;
        const retry = peer.offerer
          ? this.enqueue(peer, () => this.offer(peer, true))
          : Promise.resolve(this.sendSignal(id, { restart: true }));
        retry.catch(err => this.report(peer, err));
      }, pc.iceConnectionState === "failed" ? 1000 : 6000);
    };
    if (peer.offerer) {
      for (const { kind } of slots) pc.addTransceiver(kind, { direction: "sendrecv" });
      peer.initial = this.enqueue(peer, () => this.offer(peer, false));
      peer.initial.catch(err => this.report(peer, err));
    }
    return peer;
  }

  async applyTracks(peer) {
    const transceivers = peer.pc.getTransceivers();
    await Promise.all(transceivers.map((transceiver, index) => {
      const slot = slots[index];
      if (!slot) return;
      transceiver.direction = "sendrecv";
      return transceiver.sender.replaceTrack(this.tracks[slot.key]);
    }));
  }

  async offer(peer, restart) {
    if (peer.pc.signalingState !== "stable") return;
    await this.applyTracks(peer);
    const offer = await peer.pc.createOffer({ iceRestart: restart });
    await peer.pc.setLocalDescription(offer);
    if (!peer.closed) await this.sendSignal(peer.id, { description: offer });
  }

  async setPeers(ids) {
    if (this.closed) return;
    const present = new Set(ids);
    for (const [id, peer] of this.peers) if (!present.has(id)) this.drop(peer);
    const pending = [];
    for (const id of present) {
      if (id !== this.self && !this.peers.has(id)) pending.push(this.create(id).initial);
    }
    await Promise.all(pending);
  }

  async signal(id, payload) {
    if (this.closed || id === this.self) return;
    const peer = this.peers.get(id) || this.create(id);
    await this.enqueue(peer, async () => {
      const { pc } = peer;
      if (payload.restart && peer.offerer) return this.offer(peer, true);
      if (payload.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(payload.candidate);
        else peer.pendingIce.push(payload.candidate);
        return;
      }
      const desc = payload.description;
      if (desc?.type !== (peer.offerer ? "answer" : "offer")) return;
      await pc.setRemoteDescription(desc);
      for (const candidate of peer.pendingIce.splice(0)) await pc.addIceCandidate(candidate);
      if (desc.type === "offer") {
        await this.applyTracks(peer);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (!peer.closed) await this.sendSignal(id, { description: answer });
      }
    });
  }

  async updateTracks(changes) {
    if (this.closed) return;
    Object.assign(this.tracks, changes);
    await Promise.all(Array.from(this.peers.values(), peer =>
      this.enqueue(peer, () => this.applyTracks(peer))
    ));
  }

  setMic(stream) {
    const mic = stream?.getAudioTracks()[0] || null;
    this.meter(this.self, mic);
    return this.updateTracks({ mic });
  }

  setCamera(stream) {
    return this.updateTracks({ camera: stream?.getVideoTracks()[0] || null });
  }

  setScreen(stream) {
    return this.updateTracks({
      display: stream?.getVideoTracks()[0] || null,
      displayAudio: stream?.getAudioTracks()[0] || null,
    });
  }

  drop(peer) {
    peer.closed = true;
    clearTimeout(peer.restartTimer);
    peer.pc.close();
    this.meter(peer.id, null);
    this.peers.delete(peer.id);
  }

  close() {
    this.closed = true;
    clearInterval(this.meterTimer);
    document.removeEventListener("pointerdown", this.resumeAudio);
    for (const peer of this.peers.values()) this.drop(peer);
    this.meter(this.self, null);
    this.audio?.close().catch(() => {});
  }
}
