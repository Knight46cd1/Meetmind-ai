export class MeetingRecorder {
  constructor({ canvas, onTimerTick, onStop }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onTimerTick = onTimerTick;
    this.onStop = onStop;

    this.mediaRecorder = null;
    this.audioContext = null;
    this.analyser = null;
    this.streams = [];
    this.chunks = [];
    this.bookmarks = [];

    this.state = 'idle'; // idle | recording | paused
    this.elapsedMs = 0;
    this.lastTickAt = 0;
    this.timerInterval = null;
    this.animFrameId = null;

    this.drawIdleWaveform();
  }

  async start(sourceMode = 'mic') {
    this.cleanup();
    this.chunks = [];
    this.bookmarks = [];
    this.elapsedMs = 0;

    const finalStream = await this._acquireStream(sourceMode);

    // Setup Web Audio Analyser for live waveform
    if (!this.audioContext) {
      this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    const sourceNode = this.audioContext.createMediaStreamSource(finalStream);
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 256;
    sourceNode.connect(this.analyser);

    // Pick supported audio mimeType
    const mimeCandidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4'
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    this.mediaRecorder = mimeType
      ? new MediaRecorder(finalStream, { mimeType, audioBitsPerSecond: 96000 })
      : new MediaRecorder(finalStream);

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.chunks.push(e.data);
      }
    };

    this.mediaRecorder.onstop = () => {
      const actualMime = this.mediaRecorder.mimeType || 'audio/webm';
      const blob = new Blob(this.chunks, { type: actualMime });
      const bookmarks = [...this.bookmarks];
      const durationSec = Math.round(this.elapsedMs / 1000);
      this.cleanup();
      this.state = 'idle';
      this.drawIdleWaveform();
      if (this.onStop) {
        this.onStop({ blob, mimeType: actualMime, bookmarks, durationSec });
      }
    };

    this.mediaRecorder.start(1000); // collect chunk every 1s
    this.state = 'recording';
    this.lastTickAt = Date.now();
    this._startTimer();
    this._drawWaveform();
  }

  async _acquireStream(sourceMode) {
    if (sourceMode === 'mic') {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      this.streams.push(micStream);
      return micStream;
    }

    if (sourceMode === 'system') {
      const sysStream = await this._getSystemAudioStream();
      this.streams.push(sysStream);
      return new MediaStream(sysStream.getAudioTracks());
    }

    // 'both': mix mic + system audio
    const micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }
    });
    const sysStream = await this._getSystemAudioStream();
    this.streams.push(micStream, sysStream);

    this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const dest = this.audioContext.createMediaStreamDestination();

    const micSrc = this.audioContext.createMediaStreamSource(micStream);
    const sysSrc = this.audioContext.createMediaStreamSource(new MediaStream(sysStream.getAudioTracks()));

    micSrc.connect(dest);
    sysSrc.connect(dest);

    return dest.stream;
  }

  async _getSystemAudioStream() {
    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true, // required by browsers to show tab/screen picker
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    });

    // Stop video tracks immediately; we only need audio
    displayStream.getVideoTracks().forEach((t) => t.stop());

    const audioTracks = displayStream.getAudioTracks();
    if (!audioTracks.length) {
      throw new Error('Không phát hiện luồng âm thanh hệ thống. Hãy tích chọn "Chia sẻ âm thanh tab / hệ thống" khi trình duyệt hỏi.');
    }
    return displayStream;
  }

  pause() {
    if (this.state !== 'recording' || !this.mediaRecorder) return;
    this.mediaRecorder.pause();
    this.elapsedMs += Date.now() - this.lastTickAt;
    this.state = 'paused';
    clearInterval(this.timerInterval);
  }

  resume() {
    if (this.state !== 'paused' || !this.mediaRecorder) return;
    this.mediaRecorder.resume();
    this.lastTickAt = Date.now();
    this.state = 'recording';
    this._startTimer();
  }

  stop() {
    if (this.state === 'idle' || !this.mediaRecorder) return;
    if (this.state === 'recording') {
      this.elapsedMs += Date.now() - this.lastTickAt;
    }
    clearInterval(this.timerInterval);
    this.mediaRecorder.stop();
  }

  addBookmark(label = '') {
    const totalMs = this.state === 'recording'
      ? this.elapsedMs + (Date.now() - this.lastTickAt)
      : this.elapsedMs;
    const totalSec = Math.floor(totalMs / 1000);
    const timeStr = formatTimeMMSS(totalSec);
    const bm = { time: timeStr, seconds: totalSec, label: label || `Điểm nhấn ${this.bookmarks.length + 1}` };
    this.bookmarks.push(bm);
    return bm;
  }

  _startTimer() {
    clearInterval(this.timerInterval);
    this.timerInterval = setInterval(() => {
      const currentMs = this.elapsedMs + (Date.now() - this.lastTickAt);
      if (this.onTimerTick) {
        this.onTimerTick(formatTimeHHMMSS(Math.floor(currentMs / 1000)));
      }
    }, 250);
  }

  _drawWaveform() {
    if (this.state === 'idle' || !this.analyser) return;

    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    this.analyser.getByteFrequencyData(dataArray);

    const { width, height } = this.canvas;
    this.ctx.clearRect(0, 0, width, height);

    const barCount = 48;
    const step = Math.floor(bufferLength / barCount);
    const barWidth = (width / barCount) * 0.6;
    const gap = (width / barCount) * 0.4;

    for (let i = 0; i < barCount; i++) {
      const val = this.state === 'paused' ? 8 : dataArray[i * step];
      const barHeight = Math.max(4, (val / 255) * (height - 20));
      const x = i * (barWidth + gap) + gap / 2;
      const y = (height - barHeight) / 2;

      const grad = this.ctx.createLinearGradient(0, y, 0, y + barHeight);
      grad.addColorStop(0, '#818cf8');
      grad.addColorStop(1, '#6366f1');

      this.ctx.fillStyle = this.state === 'paused' ? '#475569' : grad;
      this.ctx.beginPath();
      this.ctx.roundRect(x, y, barWidth, barHeight, 3);
      this.ctx.fill();
    }

    this.animFrameId = requestAnimationFrame(() => this._drawWaveform());
  }

  drawIdleWaveform() {
    const { width, height } = this.canvas;
    this.ctx.clearRect(0, 0, width, height);
    this.ctx.strokeStyle = '#243047';
    this.ctx.lineWidth = 2;
    this.ctx.beginPath();
    this.ctx.moveTo(0, height / 2);
    this.ctx.lineTo(width, height / 2);
    this.ctx.stroke();
  }

  cleanup() {
    clearInterval(this.timerInterval);
    cancelAnimationFrame(this.animFrameId);
    this.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    this.streams = [];
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.analyser = null;
  }
}

export function formatTimeHHMMSS(totalSec) {
  const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function formatTimeMMSS(totalSec) {
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}
