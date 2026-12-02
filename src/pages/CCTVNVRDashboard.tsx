import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crop,
  Focus,
  HardDrive,
  Home,
  MapPin,
  Minus,
  Plus,
  Radio,
  RotateCcw,
  Server,
  Settings2,
  ShieldAlert,
  Square,
  Trash2,
  UserCheck,
  Video,
  Wifi,
  X,
} from 'lucide-react';
import { showError, showSuccess } from '@/utils/toast';

export interface IgnoreRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface NVREventItem {
  id: string;
  time: string; // HH:mm:ss
  hour: number;
  minute: number;
  type: 'person' | 'motion';
  confidence?: number;
  fill: number;
  ratio: number;
  label: string;
  personBox?: { x: number; y: number; w: number; h: number };
}

export interface NVRChannelConfig {
  id: string;
  name: string;
  model: string;
  location: string;
  rtspMain: string;
  rtspSub: string;
  onvifHost: string;
  onvifPort: number;
  go2rtcWsUrl: string;
  codec: 'H.264 (ONVIF Media2)' | 'H.265 (HEVC)';
}

const DEFAULT_CHANNELS: NVRChannelConfig[] = [
  {
    id: 'cam-1',
    name: 'CCTV H6C',
    model: 'Ezviz CS-H6C 2K+',
    location: 'Showroom & Kasir Utama',
    rtspMain: 'rtsp://admin:VERIFYCODE@192.168.1.50:554/h264/ch1/main/av_stream',
    rtspSub: 'rtsp://admin:VERIFYCODE@192.168.1.50:554/h264/ch1/sub/av_stream',
    onvifHost: '192.168.1.50',
    onvifPort: 8000,
    go2rtcWsUrl: '',
    codec: 'H.264 (ONVIF Media2)',
  },
  {
    id: 'cam-2',
    name: 'Outdoor Depan',
    model: 'Hikvision ColorVu 4MP',
    location: 'Parkiran & Pintu Masuk',
    rtspMain: 'rtsp://admin:BorneoEtam123@192.168.1.51:554/Streaming/Channels/101',
    rtspSub: 'rtsp://admin:BorneoEtam123@192.168.1.51:554/Streaming/Channels/102',
    onvifHost: '192.168.1.51',
    onvifPort: 80,
    go2rtcWsUrl: '',
    codec: 'H.264 (ONVIF Media2)',
  },
  {
    id: 'cam-3',
    name: 'Gudang Stok 10TB',
    model: 'Imou Cruiser SE+',
    location: 'Rak Penyimpanan NVR & Kabel',
    rtspMain: 'rtsp://admin:SAFETYCODE@192.168.1.52:554/cam/realmonitor?channel=1&subtype=0',
    rtspSub: 'rtsp://admin:SAFETYCODE@192.168.1.52:554/cam/realmonitor?channel=1&subtype=1',
    onvifHost: '192.168.1.52',
    onvifPort: 80,
    go2rtcWsUrl: '',
    codec: 'H.264 (ONVIF Media2)',
  },
];

const INITIAL_EVENTS: NVREventItem[] = [
  { id: 'ev-1', time: '18:12:38', hour: 18, minute: 12, type: 'person', confidence: 88, fill: 0.48, ratio: 0.042, label: 'Ada orang (88%)', personBox: { x: 0.56, y: 0.28, w: 0.16, h: 0.48 } },
  { id: 'ev-2', time: '17:55:37', hour: 17, minute: 55, type: 'motion', fill: 0.28, ratio: 0.019, label: 'Gerakan terdeteksi' },
  { id: 'ev-3', time: '17:33:46', hour: 17, minute: 33, type: 'person', confidence: 92, fill: 0.54, ratio: 0.051, label: 'Ada orang (92%)', personBox: { x: 0.34, y: 0.24, w: 0.18, h: 0.52 } },
  { id: 'ev-4', time: '14:56:08', hour: 14, minute: 56, type: 'motion', fill: 0.28, ratio: 0.017, label: 'Gerakan terdeteksi' },
  { id: 'ev-5', time: '13:25:08', hour: 13, minute: 25, type: 'person', confidence: 81, fill: 0.45, ratio: 0.036, label: 'Ada orang (81%)', personBox: { x: 0.44, y: 0.30, w: 0.15, h: 0.45 } },
  { id: 'ev-6', time: '12:43:57', hour: 12, minute: 43, type: 'person', confidence: 94, fill: 0.58, ratio: 0.064, label: 'Ada orang (94%)', personBox: { x: 0.48, y: 0.22, w: 0.19, h: 0.55 } },
  { id: 'ev-7', time: '12:21:32', hour: 12, minute: 21, type: 'motion', fill: 0.22, ratio: 0.015, label: 'Gerakan terdeteksi' },
  { id: 'ev-8', time: '11:14:16', hour: 11, minute: 14, type: 'motion', fill: 0.33, ratio: 0.023, label: 'Gerakan terdeteksi' },
  { id: 'ev-9', time: '10:11:56', hour: 10, minute: 11, type: 'person', confidence: 85, fill: 0.49, ratio: 0.039, label: 'Ada orang (85%)', personBox: { x: 0.29, y: 0.26, w: 0.17, h: 0.50 } },
  { id: 'ev-10', time: '08:42:19', hour: 8, minute: 42, type: 'person', confidence: 90, fill: 0.52, ratio: 0.047, label: 'Ada orang (90%)', personBox: { x: 0.61, y: 0.25, w: 0.16, h: 0.51 } },
  { id: 'ev-11', time: '06:18:04', hour: 6, minute: 18, type: 'motion', fill: 0.24, ratio: 0.016, label: 'Gerakan terdeteksi' },
  { id: 'ev-12', time: '02:09:44', hour: 2, minute: 9, type: 'motion', fill: 0.31, ratio: 0.021, label: 'Gerakan terdeteksi' },
];

const CROP_STEPS = [0, 15, 25, 35, 50];

const CCTVNVRDashboard: React.FC = () => {
  // Channels & active channel
  const [channels, setChannels] = useState<NVRChannelConfig[]>(() => {
    try {
      const saved = localStorage.getItem('borneo_nvr_channels_v1');
      if (saved) return JSON.parse(saved);
    } catch (_) {}
    return DEFAULT_CHANNELS;
  });
  const [activeChannelId, setActiveChannelId] = useState<string>(DEFAULT_CHANNELS[0].id);
  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || channels[0],
    [channels, activeChannelId]
  );

  // Filter tabs ("Semua" | "Ada orang" | "Hanya gerakan")
  const [eventFilter, setEventFilter] = useState<'all' | 'person' | 'motion'>('all');

  // Stream quality & mode
  const [quality, setQuality] = useState<'HD' | 'SD'>('HD');
  const [isLive, setIsLive] = useState<boolean>(true);
  const [playbackTimeLabel, setPlaybackTimeLabel] = useState<string>('');
  const [selectedEvent, setSelectedEvent] = useState<NVREventItem | null>(null);
  const [bottomViewMode, setBottomViewMode] = useState<'recordings' | 'photos'>('recordings');
  const [timelineZoomHours, setTimelineZoomHours] = useState<number>(24);
  const [timelineCursorPct, setTimelineCursorPct] = useState<number>(84.2);

  // Camera toolbar controls (matching ahwanulm/cctv-nvr)
  const [cropStepIdx, setCropStepIdx] = useState<number>(0);
  const cropTopPct = CROP_STEPS[cropStepIdx];
  const [isManualRec, setIsManualRec] = useState<boolean>(false);
  const [isAutoTrackPerson, setIsAutoTrackPerson] = useState<boolean>(true);

  // PTZ state (Pan -15..+15s, Tilt -8..+8s, Home tracking)
  const [ptzPan, setPtzPan] = useState<number>(0);
  const [ptzTilt, setPtzTilt] = useState<number>(0);
  const [ptzReturningHome, setPtzReturningHome] = useState<boolean>(false);
  const [ptzMovingDir, setPtzMovingDir] = useState<string | null>(null);

  // Modals ("zone" | "system" | "camera_setup" | null)
  const [activeModal, setActiveModal] = useState<'zone' | 'system' | 'camera_setup' | null>(null);

  // Ignore Zones (0..1 normalized coords)
  const [ignoreZones, setIgnoreZones] = useState<IgnoreRect[]>(() => {
    try {
      const saved = localStorage.getItem('borneo_nvr_ignore_zones_v1');
      if (saved) return JSON.parse(saved);
    } catch (_) {}
    return [{ x0: 0.55, y0: 0.30, x1: 0.89, y1: 0.78 }];
  });
  const [draftZones, setDraftZones] = useState<IgnoreRect[]>(ignoreZones);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  // System & 10TB Storage state
  const [diskFreeGb, setDiskFreeGb] = useState<number>(6124.4);
  const [diskTotalGb, setDiskTotalGb] = useState<number>(9315.0);
  const [retentionDays, setRetentionDays] = useState<number>(14);
  const [lastWriteSecAgo, setLastWriteSecAgo] = useState<number>(14);

  // Events & Calendar days
  const [events, setEvents] = useState<NVREventItem[]>(INITIAL_EVENTS);
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(6); // Today (index 6 of 7-day strip)

  // Live clock for OSD timestamp
  const [nowStr, setNowStr] = useState<string>('');
  const simCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const zoneCanvasRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Fetch Homelab 10TB NVR status if running locally/via tunnel
  useEffect(() => {
    let mounted = true;
    fetch('/api/nvr/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!mounted || !data) return;
        if (typeof data.disk_free_gb === 'number') setDiskFreeGb(data.disk_free_gb);
        if (typeof data.disk_total_gb === 'number') setDiskTotalGb(data.disk_total_gb);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  // Update OSD timestamp every second
  useEffect(() => {
    const updateClock = () => {
      const d = new Date();
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      const pad = (n: number) => String(n).padStart(2, '0');
      setNowStr(`${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()} · ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`);
      setLastWriteSecAgo((prev) => (prev >= 119 ? 2 : prev + 1));
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  // Animated Canvas Simulator (renders exact SMPTE test pattern + moving noise block + person bounding box + PTZ offset when LAN camera is not yet connected)
  useEffect(() => {
    const canvas = simCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let tick = 0;

    const render = () => {
      tick += 1;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Pan & tilt visual shift
      const shiftX = Math.round((ptzPan / 15) * 140);
      const shiftY = Math.round((ptzTilt / 8) * 75);

      // 7 SMPTE Color Bars (matching ahwanulm/cctv-nvr dev test pattern screenshot)
      const bars = ['#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#00e5ff', '#00b8d4'];
      const barW = w / 5.5;
      for (let i = -1; i < 7; i++) {
        ctx.fillStyle = bars[(i + 7) % bars.length];
        ctx.fillRect(i * barW - shiftX, 0, barW + 2, h);
      }

      // Vertical red accent line on left edge
      ctx.fillStyle = '#ff1744';
      ctx.fillRect(0, 0, 6, h);

      // Diagonal animated sweep beam (simulating live 15fps H.264 MSE stream)
      const sweepY = ((tick * 2.2) % (h + 220)) - 110 + shiftY;
      const grad = ctx.createLinearGradient(0, sweepY - 40, w, sweepY + 140);
      grad.addColorStop(0, 'rgba(0, 80, 255, 0.0)');
      grad.addColorStop(0.5, 'rgba(30, 64, 175, 0.72)');
      grad.addColorStop(1, 'rgba(255, 0, 128, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, sweepY - 60);
      ctx.lineTo(w, sweepY + 95);
      ctx.lineTo(w, sweepY + 155);
      ctx.lineTo(0, sweepY);
      ctx.closePath();
      ctx.fill();

      // Animated motion/person target blocks (matching the checkerboard noise blocks in panel screenshot)
      const targetX = w * 0.56 + Math.sin(tick * 0.025) * 65 - shiftX;
      const targetY = h * 0.44 + Math.cos(tick * 0.018) * 18 + shiftY;
      const cellSize = 44;
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          if ((r + c) % 2 === 0) {
            ctx.fillStyle = 'rgba(120, 140, 160, 0.75)';
            ctx.fillRect(targetX + c * cellSize, targetY + r * cellSize, cellSize - 4, cellSize - 4);
            // Pixel noise dots inside block
            for (let p = 0; p < 18; p++) {
              ctx.fillStyle = p % 2 === 0 ? 'rgba(220,240,255,0.65)' : 'rgba(30,40,55,0.65)';
              ctx.fillRect(
                targetX + c * cellSize + ((p * 13 + tick) % (cellSize - 8)),
                targetY + r * cellSize + ((p * 7 + tick) % (cellSize - 8)),
                4,
                4
              );
            }
          }
        }
      }

      // Small grey reference block on left-green bar (matching screenshot)
      ctx.fillStyle = 'rgba(120, 120, 120, 0.85)';
      ctx.fillRect(w * 0.11 - shiftX, h * 0.49 + shiftY, 26, 62);

      // If YOLOX-nano Auto-Track Person is enabled or viewing a person event, draw detection box
      if (isAutoTrackPerson || selectedEvent?.type === 'person') {
        const bx = selectedEvent?.personBox ? selectedEvent.personBox.x * w : targetX - 10;
        const by = selectedEvent?.personBox ? selectedEvent.personBox.y * h : targetY - 14;
        const bw = selectedEvent?.personBox ? selectedEvent.personBox.w * w : cellSize * 3 + 16;
        const bh = selectedEvent?.personBox ? selectedEvent.personBox.h * h : cellSize * 3 + 24;

        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 3;
        ctx.strokeRect(bx, by, bw, bh);

        ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
        ctx.fillRect(bx, by - 24, 152, 24);
        ctx.fillStyle = '#090d16';
        ctx.font = 'bold 12px Inter, system-ui, sans-serif';
        ctx.fillText(
          `YOLOX person ${selectedEvent?.confidence || 89}%`,
          bx + 8,
          by - 8
        );
      }

      // Top crop mask if user clicked "Potong Atas" (when camera is mounted too high near ceiling)
      if (cropTopPct > 0) {
        const cropH = Math.round((cropTopPct / 100) * h);
        ctx.fillStyle = 'rgba(10, 12, 16, 0.94)';
        ctx.fillRect(0, 0, w, cropH);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(0, cropH);
        ctx.lineTo(w, cropH);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [ptzPan, ptzTilt, isAutoTrackPerson, selectedEvent, cropTopPct]);

  // PTZ control handler (tap = 450ms auto-extend for ONVIF motor dead-time, or return to "Depan")
  const handlePtzMove = useCallback(
    (dir: 'up' | 'down' | 'left' | 'right') => {
      if (ptzReturningHome) return;
      setPtzMovingDir(dir);
      const step = 1.2;
      if (dir === 'left') setPtzPan((p) => Math.max(-15, Math.round((p - step) * 10) / 10));
      if (dir === 'right') setPtzPan((p) => Math.min(15, Math.round((p + step) * 10) / 10));
      if (dir === 'up') setPtzTilt((t) => Math.min(8, Math.round((t + step) * 10) / 10));
      if (dir === 'down') setPtzTilt((t) => Math.max(-8, Math.round((t - step) * 10) / 10));

      fetch('/api/nvr/ptz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: dir, ms: 450 }),
      }).catch(() => {});

      setTimeout(() => setPtzMovingDir(null), 350);
    },
    [ptzReturningHome]
  );

  const handleReturnHome = useCallback(() => {
    if (ptzReturningHome) {
      setPtzReturningHome(false);
      return;
    }
    if (ptzPan === 0 && ptzTilt === 0) {
      showSuccess('Kamera sudah berada di posisi Depan (selisih 0.0s)');
      return;
    }
    setPtzReturningHome(true);
    fetch('/api/nvr/ptz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'home' }),
    }).catch(() => {});

    const timer = setInterval(() => {
      setPtzPan((p) => {
        if (Math.abs(p) <= 0.8) return 0;
        return Math.round((p - Math.sign(p) * 0.8) * 10) / 10;
      });
      setPtzTilt((t) => {
        if (Math.abs(t) <= 0.6) return 0;
        return Math.round((t - Math.sign(t) * 0.6) * 10) / 10;
      });
    }, 120);

    setTimeout(() => {
      clearInterval(timer);
      setPtzPan(0);
      setPtzTilt(0);
      setPtzReturningHome(false);
      showSuccess('Kamera kembali ke posisi Depan (Home)');
    }, 950);
  }, [ptzPan, ptzTilt, ptzReturningHome]);

  const handleSaveAsHome = useCallback(() => {
    setPtzPan(0);
    setPtzTilt(0);
    fetch('/api/nvr/ptz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save_home' }),
    }).catch(() => {});
    showSuccess('Posisi kamera saat ini disimpan sebagai "Depan" (/opt/cctv/ptz_home.json)');
  }, []);

  const handleSnapshot = useCallback(() => {
    const canvas = simCanvasRef.current;
    if (!canvas) return;
    try {
      const link = document.createElement('a');
      link.download = `${activeChannel.name.replace(/\s+/g, '_')}_${Date.now()}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      showSuccess('Foto bukti instan berhasil diunduh (.latest.jpg)');
    } catch (_) {
      showError('Gagal menyimpan snapshot');
    }
  }, [activeChannel.name]);

  // Filtered events for right sidebar & timeline
  const filteredEvents = useMemo(() => {
    if (eventFilter === 'person') return events.filter((e) => e.type === 'person');
    if (eventFilter === 'motion') return events.filter((e) => e.type === 'motion');
    return events;
  }, [events, eventFilter]);

  // Hourly clip cards below 24h timeline (18:00, 17:00, 16:00, 15:00, 14:00, 13:00, 12:00)
  const hourlyCards = useMemo(() => {
    return [18, 17, 16, 15, 14, 13, 12, 11, 10, 8].map((hr) => {
      const evCount = events.filter((e) => e.hour === hr).length;
      const clipCount = hr === 18 ? 11 : 30;
      return {
        hourLabel: `${String(hr).padStart(2, '0')}:00`,
        hour: hr,
        clipCount,
        evCount,
      };
    });
  }, [events]);

  // 7-day calendar header strip in right sidebar
  const weekDays = useMemo(() => {
    const names = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
    return [23, 24, 25, 26, 27, 28, 29].map((dayNum, idx) => ({
      name: names[idx],
      dayNum,
      hasEvents: idx >= 4,
    }));
  }, []);

  // Calculate percentage of area ignored by zones
  const ignoredAreaPct = useMemo(() => {
    const total = draftZones.reduce(
      (acc, z) => acc + Math.abs(z.x1 - z.x0) * Math.abs(z.y1 - z.y0),
      0
    );
    return Math.min(100, Math.round(total * 100));
  }, [draftZones]);

  // Mouse handlers for drawing ignore zones
  const getRelativeCoords = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = zoneCanvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleZoneMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const pt = getRelativeCoords(e);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handleZoneMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    setDragCurrent(getRelativeCoords(e));
  };

  const handleZoneMouseUp = () => {
    if (dragStart && dragCurrent) {
      const x0 = Math.min(dragStart.x, dragCurrent.x);
      const y0 = Math.min(dragStart.y, dragCurrent.y);
      const x1 = Math.max(dragStart.x, dragCurrent.x);
      const y1 = Math.max(dragStart.y, dragCurrent.y);
      if (x1 - x0 > 0.04 && y1 - y0 > 0.04) {
        setDraftZones((prev) => [...prev, { x0, y0, x1, y1 }]);
      }
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  const handleSaveZones = () => {
    setIgnoreZones(draftZones);
    localStorage.setItem('borneo_nvr_ignore_zones_v1', JSON.stringify(draftZones));
    fetch('/api/nvr/zones', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignore: draftZones.map((z) => [z.x0, z.y0, z.x1, z.y1]) }),
    }).catch(() => {});
    setActiveModal(null);
    showSuccess(`Disimpan: ${draftZones.length} zona abaikan deteksi gerak (±${ignoredAreaPct}% area)`);
  };

  const ptzDisplacement = useMemo(
    () => Math.round(Math.hypot(ptzPan, ptzTilt) * 10) / 10,
    [ptzPan, ptzTilt]
  );

  return (
    <div className="-m-4 sm:-m-6 lg:-m-8 min-h-[calc(100vh-4rem)] bg-[#0b0d10] text-[#e5e7eb] font-sans select-none">
      <div className="flex flex-col xl:flex-row min-h-[calc(100vh-4rem)]">
        {/* =================================================================== */}
        {/* 1. LEFT ICON RAIL (1:1 ahwanulm/cctv-nvr dark rail navigation)      */}
        {/* =================================================================== */}
        <aside className="flex xl:flex-col items-center justify-between xl:justify-start gap-2 px-4 py-3 xl:py-5 xl:px-3 border-b xl:border-b-0 xl:border-r border-white/[0.07] bg-[#0b0d10] shrink-0">
          <div className="flex items-center xl:flex-col gap-3">
            <span className="text-xs font-extrabold tracking-tight text-white/90 whitespace-nowrap">
              {activeChannel.name}
            </span>

            <div className="flex xl:flex-col items-center gap-1.5 xl:mt-3">
              {/* Live / Home Button */}
              <button
                type="button"
                onClick={() => {
                  setIsLive(true);
                  setSelectedEvent(null);
                  setActiveModal(null);
                }}
                title="Panel Utama & Live View"
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
                  activeModal === null
                    ? 'bg-[#e5e7eb] text-[#0b0d10] shadow-md'
                    : 'text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Home className="h-5 w-5" />
              </button>

              {/* Motion Events Filter Toggle */}
              <button
                type="button"
                onClick={() =>
                  setEventFilter((prev) =>
                    prev === 'all' ? 'person' : prev === 'person' ? 'motion' : 'all'
                  )
                }
                title="Filter Deteksi Orang / Gerakan"
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
                  eventFilter !== 'all'
                    ? 'bg-amber-500/20 text-amber-400 ring-1 ring-amber-500/40'
                    : 'text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Bell className="h-5 w-5" />
              </button>

              {/* Ignore Zones Modal Trigger */}
              <button
                type="button"
                onClick={() => {
                  setDraftZones(ignoreZones);
                  setActiveModal('zone');
                }}
                title="Atur Zona yang Diabaikan Deteksi Gerak"
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
                  activeModal === 'zone'
                    ? 'bg-[#e5e7eb] text-[#0b0d10]'
                    : 'text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Focus className="h-5 w-5" />
              </button>

              {/* System & 10TB HDD Status Modal Trigger */}
              <button
                type="button"
                onClick={() => setActiveModal('system')}
                title="Status Sistem & Sisa Ruang HDD 10TB"
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
                  activeModal === 'system'
                    ? 'bg-[#e5e7eb] text-[#0b0d10]'
                    : 'text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Server className="h-5 w-5" />
              </button>

              {/* LAN Camera & ONVIF Setup Modal Trigger */}
              <button
                type="button"
                onClick={() => setActiveModal('camera_setup')}
                title="Koneksi Kamera LAN (RTSP / ONVIF / go2rtc)"
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
                  activeModal === 'camera_setup'
                    ? 'bg-[#e5e7eb] text-[#0b0d10]'
                    : 'text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Settings2 className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Back to GIS Command Center link */}
          <div className="xl:mt-auto pt-0 xl:pt-4">
            <Link
              to="/cctv-command"
              title="Buka Peta GIS & Garansi CCTV"
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-500/15 text-teal-400 border border-teal-500/30 hover:bg-teal-500/25 transition-all"
            >
              <MapPin className="h-5 w-5" />
            </Link>
          </div>
        </aside>

        {/* =================================================================== */}
        {/* 2. CENTER MAIN STAGE: FILTER PILLS, LIVE MSE PLAYER, 24H TIMELINE   */}
        {/* =================================================================== */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 py-4 flex flex-col justify-between">
          {/* Top Bar: Filter Pills ("Semua", "Ada orang", "Hanya gerakan") + Multi-Camera Switcher + Online Status */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEventFilter('all')}
                className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                  eventFilter === 'all'
                    ? 'bg-[#e5e7eb] text-[#0b0d10]'
                    : 'text-white/65 hover:text-white hover:bg-white/5'
                }`}
              >
                Semua
              </button>
              <button
                type="button"
                onClick={() => setEventFilter('person')}
                className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 ${
                  eventFilter === 'person'
                    ? 'bg-amber-400 text-[#0b0d10]'
                    : 'text-white/65 hover:text-white hover:bg-white/5'
                }`}
              >
                Ada orang
                <span className="rounded-full bg-amber-500/20 px-1.5 py-0.2 text-[10px] text-amber-300">
                  {events.filter((e) => e.type === 'person').length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setEventFilter('motion')}
                className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                  eventFilter === 'motion'
                    ? 'bg-[#e5e7eb] text-[#0b0d10]'
                    : 'text-white/65 hover:text-white hover:bg-white/5'
                }`}
              >
                Hanya gerakan
              </button>
            </div>

            <div className="flex items-center gap-2">
              {/* Channel selector pill */}
              <div className="flex items-center gap-1 rounded-full bg-white/[0.06] border border-white/10 p-1">
                {channels.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setActiveChannelId(ch.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all ${
                      ch.id === activeChannel.id
                        ? 'bg-white/15 text-white shadow-xs'
                        : 'text-white/55 hover:text-white/90'
                    }`}
                  >
                    {ch.name}
                  </button>
                ))}
              </div>

              {/* Camera online / simulation status pill */}
              <button
                type="button"
                onClick={() => setActiveModal('camera_setup')}
                className="flex items-center gap-2 rounded-full bg-[#161920] border border-white/10 px-3.5 py-1.5 text-xs font-semibold text-white/90 hover:bg-white/10 transition-all"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>
                  {activeChannel.go2rtcWsUrl ? 'Kamera online' : 'Kamera online (Simulasi Dev)'}
                </span>
              </button>
            </div>
          </div>

          {/* ================================================================= */}
          {/* VIDEO VIEWPORT (16:9 Rounded Container with Overlay Controls)     */}
          {/* ================================================================= */}
          <div className="relative w-full aspect-video max-h-[62vh] rounded-2xl overflow-hidden bg-[#050608] border border-white/10 shadow-2xl">
            {/* Simulated or Live WebSocket MSE Video Canvas */}
            <canvas
              ref={simCanvasRef}
              width={1280}
              height={720}
              className="h-full w-full object-cover"
            />
            {activeChannel.go2rtcWsUrl && (
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}

            {/* Top-Left Stream Status Badges: LIVE | HD/SD | MSE */}
            <div className="absolute top-3.5 left-3.5 flex items-center gap-1.5 z-10">
              <button
                type="button"
                onClick={() => {
                  setIsLive(true);
                  setSelectedEvent(null);
                  setTimelineCursorPct(84.2);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-black uppercase tracking-wider transition-all ${
                  isLive
                    ? 'bg-[#e11d48] text-white shadow-md shadow-rose-900/50'
                    : 'bg-black/65 text-white/80 hover:bg-[#e11d48] hover:text-white backdrop-blur-md'
                }`}
              >
                {isLive ? 'LIVE' : `PUTAR ULANG · ${playbackTimeLabel}`}
              </button>

              <button
                type="button"
                onClick={() => setQuality((q) => (q === 'HD' ? 'SD' : 'HD'))}
                title="Ganti Resolusi Stream (HD 2304x1296 / SD 768x432)"
                className="px-2.5 py-1 rounded-md bg-black/65 hover:bg-black/80 text-white/90 text-[11px] font-bold backdrop-blur-md border border-white/10 transition-all"
              >
                {quality}
              </button>

              <span
                title="go2rtc fMP4 MSE over WebSocket (~0.1s latency, zero transcode)"
                className="px-2.5 py-1 rounded-md bg-black/65 text-white/85 text-[11px] font-bold backdrop-blur-md border border-white/10"
              >
                MSE
              </span>

              {cropTopPct > 0 && (
                <span className="px-2.5 py-1 rounded-md bg-amber-500/25 text-amber-300 text-[11px] font-bold backdrop-blur-md border border-amber-500/30">
                  Potong atas {cropTopPct}%
                </span>
              )}
            </div>

            {/* Top-Right Action Buttons: Crop Top | Manual Record | Snapshot | Auto-Track Person */}
            <div className="absolute top-3.5 right-3.5 flex items-center gap-2 z-10">
              {/* 1. Potong Atas (Crop ceiling when mounted too high) */}
              <button
                type="button"
                onClick={() => {
                  const next = (cropStepIdx + 1) % CROP_STEPS.length;
                  setCropStepIdx(next);
                  showSuccess(
                    CROP_STEPS[next] === 0
                      ? 'Tampilan kembali penuh (100%)'
                      : `Potong langit-langit atas: ${CROP_STEPS[next]}% (rekaman HDD tetap utuh)`
                  );
                }}
                title="Potong Atas (15% -> 25% -> 35% -> 50% -> Penuh)"
                className={`flex h-9 w-9 items-center justify-center rounded-xl backdrop-blur-md border transition-all ${
                  cropTopPct > 0
                    ? 'bg-amber-400 text-[#0b0d10] border-amber-300 font-bold'
                    : 'bg-black/60 text-white/85 border-white/10 hover:bg-black/80'
                }`}
              >
                <Crop className="h-4 w-4" />
              </button>

              {/* 2. Rekam Manual (recmanual.sh) */}
              <button
                type="button"
                onClick={() => {
                  setIsManualRec((r) => {
                    const next = !r;
                    showSuccess(
                      next
                        ? 'Rekam manual diaktifkan ke Z:\\Storage10T'
                        : 'Rekam manual dihentikan (kembali ke jadwal 24 jam)'
                    );
                    return next;
                  });
                }}
                title="Rekam Manual ke HDD 10TB"
                className={`flex h-9 w-9 items-center justify-center rounded-xl backdrop-blur-md border transition-all ${
                  isManualRec
                    ? 'bg-rose-600 text-white border-rose-400 animate-pulse'
                    : 'bg-black/60 text-white/85 border-white/10 hover:bg-black/80'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-current" />
              </button>

              {/* 3. Snapshot Bukti Instan (.latest.jpg) */}
              <button
                type="button"
                onClick={handleSnapshot}
                title="Ambil Foto Bukti Instan (ring muxer 2fps)"
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-black/60 hover:bg-black/80 text-white/85 border border-white/10 backdrop-blur-md transition-all"
              >
                <Camera className="h-4 w-4" />
              </button>

              {/* 4. Ikuti Orang (Auto-Track Person via YOLOX-nano + ONVIF PTZ) */}
              <button
                type="button"
                onClick={() => {
                  setIsAutoTrackPerson((prev) => {
                    const next = !prev;
                    showSuccess(
                      next
                        ? 'Ikuti Orang (Auto-Tracking YOLOX-nano) AKTIF'
                        : 'Ikuti Orang (Auto-Tracking) DINONAKTIFKAN'
                    );
                    return next;
                  });
                }}
                title="Ikuti Orang Otomatis (YOLOX-nano + PTZ Auto-Track)"
                className={`flex h-9 w-9 items-center justify-center rounded-xl backdrop-blur-md border transition-all ${
                  isAutoTrackPerson
                    ? 'bg-[#f59e0b] text-[#0b0d10] border-amber-300 shadow-lg shadow-amber-500/30'
                    : 'bg-black/60 text-white/85 border-white/10 hover:bg-black/80'
                }`}
              >
                <Focus className="h-4 w-4" />
              </button>
            </div>

            {/* Bottom-Left Camera Name & Real-Time Timestamp OSD */}
            <div className="absolute bottom-3.5 left-4 z-10 pointer-events-none drop-shadow-md">
              <div className="text-sm font-extrabold text-white tracking-tight">
                {activeChannel.name}
              </div>
              <div className="text-xs font-medium text-white/80">
                {nowStr}
                {ptzDisplacement > 0 && (
                  <span className="ml-2 text-amber-300 font-semibold">
                    · Selisih depan: {ptzDisplacement}s
                  </span>
                )}
              </div>
            </div>

            {/* =============================================================== */}
            {/* FLOATING TRANSLUCENT PTZ PAD (Bottom-Right 1:1 ahwanulm/cctv-nvr)*/}
            {/* =============================================================== */}
            <div className="absolute bottom-3.5 right-3.5 z-10 w-44 rounded-2xl bg-[#14181f]/80 backdrop-blur-xl border border-white/15 p-3 shadow-2xl">
              <div className="grid grid-cols-3 gap-1.5 place-items-center">
                <div />
                <button
                  type="button"
                  onClick={() => handlePtzMove('up')}
                  disabled={ptzReturningHome}
                  title="Tilt Atas (ONVIF LAN ~60ms)"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all active:scale-95 ${
                    ptzMovingDir === 'up' ? 'ring-2 ring-amber-400 bg-white/25' : ''
                  }`}
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
                <div />

                <button
                  type="button"
                  onClick={() => handlePtzMove('left')}
                  disabled={ptzReturningHome}
                  title="Pan Kiri (ONVIF LAN ~60ms)"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all active:scale-95 ${
                    ptzMovingDir === 'left' ? 'ring-2 ring-amber-400 bg-white/25' : ''
                  }`}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                {/* Center Button: "⟲ Depan" (Home) or Cancel "■" while returning */}
                <button
                  type="button"
                  onClick={handleReturnHome}
                  title={
                    ptzReturningHome
                      ? 'Batalkan gerakan kembali ke Depan'
                      : 'Kembalikan kamera ke posisi Depan (Home)'
                  }
                  className={`flex h-10 w-10 items-center justify-center rounded-xl font-bold transition-all active:scale-95 ${
                    ptzReturningHome
                      ? 'bg-amber-400 text-[#0b0d10] animate-pulse'
                      : 'bg-[#e5e7eb] text-[#0b0d10] hover:bg-white shadow-md'
                  }`}
                >
                  {ptzReturningHome ? (
                    <Square className="h-4 w-4 fill-current" />
                  ) : (
                    <Home className="h-4 w-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handlePtzMove('right')}
                  disabled={ptzReturningHome}
                  title="Pan Kanan (ONVIF LAN ~60ms)"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all active:scale-95 ${
                    ptzMovingDir === 'right' ? 'ring-2 ring-amber-400 bg-white/25' : ''
                  }`}
                >
                  <ChevronRight className="h-4 w-4" />
                </button>

                <div />
                <button
                  type="button"
                  onClick={() => handlePtzMove('down')}
                  disabled={ptzReturningHome}
                  title="Tilt Bawah (ONVIF LAN ~60ms)"
                  className={`flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all active:scale-95 ${
                    ptzMovingDir === 'down' ? 'ring-2 ring-amber-400 bg-white/25' : ''
                  }`}
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
                <div />
              </div>

              <button
                type="button"
                onClick={handleSaveAsHome}
                className="mt-2.5 w-full rounded-full bg-white/10 hover:bg-white/20 py-1.5 text-[11px] font-semibold text-white/90 transition-all"
              >
                Simpan sbg depan
              </button>
            </div>
          </div>

          {/* ================================================================= */}
          {/* 24-HOUR RECORDING TIMELINE & HOURLY CLIP CARDS                    */}
          {/* ================================================================= */}
          <div className="mt-4">
            {/* Timeline Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-extrabold text-white">Hari Ini, 29 Nov</span>
                <span className="text-xs text-white/50">
                  551 klip · {events.length} gerakan ({events.filter((e) => e.type === 'person').length} ada orang)
                </span>
              </div>

              <div className="flex items-center gap-1 rounded-full bg-[#161920] border border-white/10 p-1">
                <button
                  type="button"
                  onClick={() => setBottomViewMode('recordings')}
                  className={`px-3.5 py-1 rounded-full text-xs font-bold transition-all ${
                    bottomViewMode === 'recordings'
                      ? 'bg-[#e5e7eb] text-[#0b0d10]'
                      : 'text-white/65 hover:text-white'
                  }`}
                >
                  Rekaman HDD
                </button>
                <button
                  type="button"
                  onClick={() => setBottomViewMode('photos')}
                  className={`px-3.5 py-1 rounded-full text-xs font-bold transition-all ${
                    bottomViewMode === 'photos'
                      ? 'bg-[#e5e7eb] text-[#0b0d10]'
                      : 'text-white/65 hover:text-white'
                  }`}
                >
                  Foto gerakan
                </button>
              </div>
            </div>

            {/* Hour Ruler (00:00 .. 23:59) */}
            <div className="flex items-center justify-between text-[11px] text-white/45 mb-1.5 px-0.5">
              <span>00:00</span>
              <span>04:00</span>
              <span>08:00</span>
              <span>12:00</span>
              <span>16:00</span>
              <span>20:00</span>
              <span>23:59</span>
            </div>

            {/* Interactive 24h Recording Bar */}
            <div
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = Math.max(0, Math.min(84.2, ((e.clientX - rect.left) / rect.width) * 100));
                setTimelineCursorPct(pct);
                const totalMins = Math.round((pct / 100) * 24 * 60);
                const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
                const mm = String(totalMins % 60).padStart(2, '0');
                if (pct > 83) {
                  setIsLive(true);
                } else {
                  setIsLive(false);
                  setPlaybackTimeLabel(`${hh}:${mm}:00`);
                }
              }}
              className="relative h-7 w-full rounded-lg bg-[#161920] cursor-pointer overflow-visible flex items-center"
            >
              {/* Recorded continuous segments up to current time (84.2%) */}
              <div
                style={{ width: '84.2%' }}
                className="h-full rounded-l-lg bg-[#4b5563]/70 flex items-center justify-between"
              >
                {/* Simulated brief 2-min gap markers matching screenshot */}
                <div className="ml-[33%] h-full w-[2px] bg-[#0b0d10]" />
                <div className="ml-[12%] h-full w-[2px] bg-[#0b0d10]" />
              </div>

              {/* Cursor Line + "LIVE" Pill */}
              <div
                style={{ left: `${timelineCursorPct}%` }}
                className="absolute -top-1.5 -bottom-4 flex flex-col items-center -translate-x-1/2 z-20 pointer-events-none"
              >
                <span className="rounded-md bg-[#e5e7eb] px-2 py-0.5 text-[10px] font-black text-[#0b0d10] shadow-md">
                  {isLive ? 'LIVE' : playbackTimeLabel.slice(0, 5)}
                </span>
                <div className="w-[2px] flex-1 bg-white shadow-sm" />
              </div>
            </div>

            {/* Orange Motion Intensity Bars below the recording strip */}
            <div className="relative h-5 w-full mt-1 border-b border-white/[0.07]">
              {events.map((ev) => {
                const pct = ((ev.hour * 60 + ev.minute) / (24 * 60)) * 100;
                const heightPx = Math.max(8, Math.min(18, Math.round(ev.fill * 32)));
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      setSelectedEvent(ev);
                      setIsLive(false);
                      setPlaybackTimeLabel(ev.time);
                      setTimelineCursorPct(pct);
                    }}
                    style={{ left: `${pct}%`, height: `${heightPx}px` }}
                    title={`${ev.time} · ${ev.label} (fill ${ev.fill})`}
                    className={`absolute bottom-0.5 w-1.5 -translate-x-1/2 rounded-t-sm transition-transform hover:scale-125 ${
                      ev.type === 'person' ? 'bg-[#f59e0b]' : 'bg-[#d97706]/75'
                    }`}
                  />
                );
              })}
            </div>

            {/* Legend Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 mt-2 text-[11px] text-white/50">
              <div className="flex flex-wrap items-center gap-4">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-3.5 rounded-xs bg-[#4b5563]" /> Terekam
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-3.5 rounded-xs bg-rose-500/40 border border-rose-500/60" /> Tidak lengkap
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-3.5 rounded-xs border border-white/25" /> Celah
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#f59e0b]" /> Gerakan (makin tinggi makin sering)
                </span>
              </div>

              {/* Timeline Zoom Controls (24 jam / + / -) */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTimelineZoomHours((h) => Math.min(24, h * 2))}
                  className="p-1 rounded-md hover:bg-white/10 text-white/60 hover:text-white"
                  title="Perkecil Timeline"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="text-[11px] font-bold text-white/75">{timelineZoomHours} jam</span>
                <button
                  type="button"
                  onClick={() => setTimelineZoomHours((h) => Math.max(3, Math.floor(h / 2)))}
                  className="p-1 rounded-md hover:bg-white/10 text-white/60 hover:text-white"
                  title="Perbesar Timeline"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Hourly Clip Cards Carousel (18:00, 17:00, 16:00, 15:00...) */}
            <div className="mt-3 flex items-center gap-3 overflow-x-auto pb-2 scrollbar-thin">
              {hourlyCards.map((card) => (
                <button
                  key={card.hour}
                  type="button"
                  onClick={() => {
                    setIsLive(false);
                    setPlaybackTimeLabel(`${card.hourLabel}:00`);
                    setTimelineCursorPct((card.hour / 24) * 100);
                    showSuccess(`Memutar rekaman HDD jam ${card.hourLabel} (gapless double-video)`);
                  }}
                  className="group shrink-0 w-40 text-left focus:outline-none"
                >
                  <div className="relative h-20 w-full rounded-xl overflow-hidden border border-white/10 bg-[#161920] group-hover:border-amber-400/70 transition-all">
                    {/* Miniature SMPTE / camera preview background */}
                    <div
                      className="h-full w-full opacity-85 group-hover:scale-105 transition-transform"
                      style={{
                        background:
                          'linear-gradient(90deg, #ef4444 0% 14%, #eab308 14% 32%, #22c55e 32% 52%, #06b6d4 52% 72%, #3b82f6 72% 86%, #d946ef 86% 100%)',
                      }}
                    />
                    <span className="absolute top-1.5 left-1.5 rounded-md bg-black/75 px-2 py-0.5 text-[11px] font-extrabold text-white backdrop-blur-xs">
                      {card.hourLabel}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-white/60 group-hover:text-white">
                    {card.clipCount} klip · {card.evCount} gerakan
                  </div>
                </button>
              ))}
            </div>
          </div>
        </main>

        {/* =================================================================== */}
        {/* 3. RIGHT SIDEBAR: "GERAKAN" + WEEKLY CALENDAR + EVENT LIST          */}
        {/* =================================================================== */}
        <aside className="w-full xl:w-80 border-t xl:border-t-0 xl:border-l border-white/[0.07] bg-[#0b0d10] px-4 py-4 flex flex-col shrink-0">
          {/* Header */}
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-lg font-extrabold text-white tracking-tight">Gerakan</h2>
            <span className="text-xs font-medium text-white/50">
              {filteredEvents.length} kejadian
            </span>
          </div>

          {/* 7-Day Weekly Strip (Sen 23 .. Min 29) */}
          <div className="grid grid-cols-7 gap-1 mb-4">
            {weekDays.map((d, idx) => {
              const active = idx === selectedDayIdx;
              return (
                <button
                  key={d.dayNum}
                  type="button"
                  onClick={() => setSelectedDayIdx(idx)}
                  className={`flex flex-col items-center py-1.5 rounded-xl transition-all ${
                    active
                      ? 'bg-[#e5e7eb] text-[#0b0d10] font-black shadow-sm'
                      : 'text-white/55 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="text-[10px] font-medium opacity-75">{d.name}</span>
                  <span className="text-xs font-extrabold mt-0.5">{d.dayNum}</span>
                  <span
                    className={`mt-1 h-1 w-1 rounded-full ${
                      d.hasEvents
                        ? active
                          ? 'bg-[#0b0d10]'
                          : 'bg-amber-400'
                        : 'bg-transparent'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {/* Scrollable Motion & Person Detection Event Feed */}
          <div className="flex-1 space-y-2.5 overflow-y-auto max-h-[calc(100vh-14rem)] pr-1">
            {filteredEvents.map((ev) => {
              const isSelected = selectedEvent?.id === ev.id;
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    setSelectedEvent(ev);
                    setIsLive(false);
                    setPlaybackTimeLabel(ev.time);
                    setTimelineCursorPct(((ev.hour * 60 + ev.minute) / (24 * 60)) * 100);
                  }}
                  className={`w-full flex items-center gap-3 p-2 rounded-xl text-left border transition-all ${
                    isSelected
                      ? 'bg-white/10 border-amber-400/60'
                      : 'bg-transparent border-transparent hover:bg-white/[0.04] hover:border-white/10'
                  }`}
                >
                  {/* Event Thumbnail */}
                  <div className="relative h-14 w-24 shrink-0 rounded-lg overflow-hidden border border-white/10">
                    <div
                      className="h-full w-full"
                      style={{
                        background:
                          'linear-gradient(90deg, #22c55e 0% 20%, #eab308 20% 40%, #2563eb 40% 60%, #d946ef 60% 80%, #06b6d4 80% 100%)',
                      }}
                    />
                    {ev.type === 'person' && (
                      <span className="absolute bottom-1 right-1 rounded-xs bg-amber-400 px-1 py-0.2 text-[9px] font-black text-[#0b0d10]">
                        ORANG
                      </span>
                    )}
                  </div>

                  {/* Event Details */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-xs font-bold truncate ${
                          ev.type === 'person' ? 'text-amber-300' : 'text-white/90'
                        }`}
                      >
                        {ev.label}
                      </span>
                    </div>
                    <div className="text-[11px] text-white/45 mt-0.5">
                      fill {ev.fill.toFixed(2).replace('.', ',')}
                    </div>
                    <div className="text-[11px] font-mono text-white/55 mt-0.5">{ev.time}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      </div>

      {/* ===================================================================== */}
      {/* MODAL 1: "ZONA YANG DIABAIKAN" (1:1 Drag-to-Draw Ignore Zones Modal)  */}
      {/* ===================================================================== */}
      {activeModal === 'zone' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-3xl rounded-2xl bg-[#161920] border border-white/15 p-5 shadow-2xl">
            <h3 className="text-base font-extrabold text-white">Zona yang diabaikan</h3>
            <p className="text-xs text-white/60 mt-1">
              Seret di gambar untuk menandai area yang tidak perlu dideteksi — TV, jendela berpohon,
              cermin, kipas, atau jalan raya. Klik sebuah zona untuk menghapusnya. Rekaman HDD 10TB
              tidak terpengaruh.
            </p>

            {/* Interactive Drawing Surface */}
            <div
              ref={zoneCanvasRef}
              onMouseDown={handleZoneMouseDown}
              onMouseMove={handleZoneMouseMove}
              onMouseUp={handleZoneMouseUp}
              className="relative mt-4 w-full aspect-video rounded-xl overflow-hidden cursor-crosshair border border-white/15 select-none"
              style={{
                background:
                  'linear-gradient(90deg, #ff0000 0% 18%, #ffff00 18% 36%, #00ff00 36% 54%, #0000ff 54% 72%, #ff00ff 72% 86%, #00ffff 86% 100%)',
              }}
            >
              {/* Timestamp overlay in top-left matching screenshot */}
              <div className="absolute top-3 left-3 rounded-md bg-black/80 px-2.5 py-1 font-mono text-sm font-bold text-amber-400">
                00:00:00.000
              </div>

              {/* Existing Ignore Rectangles */}
              {draftZones.map((z, idx) => (
                <div
                  key={idx}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDraftZones((prev) => prev.filter((_, i) => i !== idx));
                  }}
                  title="Klik untuk menghapus zona ini"
                  style={{
                    left: `${z.x0 * 100}%`,
                    top: `${z.y0 * 100}%`,
                    width: `${(z.x1 - z.x0) * 100}%`,
                    height: `${(z.y1 - z.y0) * 100}%`,
                  }}
                  className="absolute border-2 border-rose-500 bg-rose-500/25 hover:bg-rose-500/40 transition-colors flex items-start justify-end p-1.5 cursor-pointer"
                >
                  <span className="rounded-xs bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    Zona #{idx + 1} ×
                  </span>
                </div>
              ))}

              {/* Active Drag Preview Rectangle */}
              {dragStart && dragCurrent && (
                <div
                  style={{
                    left: `${Math.min(dragStart.x, dragCurrent.x) * 100}%`,
                    top: `${Math.min(dragStart.y, dragCurrent.y) * 100}%`,
                    width: `${Math.abs(dragCurrent.x - dragStart.x) * 100}%`,
                    height: `${Math.abs(dragCurrent.y - dragStart.y) * 100}%`,
                  }}
                  className="absolute border-2 border-dashed border-white bg-rose-500/30 pointer-events-none"
                />
              )}
            </div>

            {/* Footer Controls */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setDraftZones([])}
                  className="rounded-full border border-white/20 px-4 py-1.5 text-xs font-bold text-white/85 hover:bg-white/10"
                >
                  Hapus semua
                </button>
                <span className="text-xs text-white/55">
                  {draftZones.length} zona · ±{ignoredAreaPct}% gambar diabaikan
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  className="rounded-full bg-white/10 hover:bg-white/15 px-4 py-1.5 text-xs font-bold text-white"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveZones}
                  className="rounded-full bg-[#e5e7eb] hover:bg-white px-5 py-1.5 text-xs font-extrabold text-[#0b0d10]"
                >
                  Simpan
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: "SISTEM" (1:1 System Status & 10TB Storage Progress Bar)     */}
      {/* ===================================================================== */}
      {activeModal === 'system' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#161920] border border-white/15 p-5 shadow-2xl">
            <h3 className="text-base font-extrabold text-white mb-3">Sistem</h3>

            <div className="divide-y divide-white/[0.08] text-xs">
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">Kamera</span>
                <span className="font-bold text-emerald-400">
                  {activeChannel.go2rtcWsUrl ? 'online (LAN)' : 'online (Simulasi Dev)'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">Perekam (-c:v copy)</span>
                <span className="font-bold text-white">aktif</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">Rekam manual</span>
                <span className="font-bold text-white">
                  {isManualRec ? 'aktif (menulis ke 10TB)' : 'mati (terjadwal)'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">Deteksi gerak + YOLOX-nano</span>
                <span className="font-bold text-white">aktif</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">Total gerakan</span>
                <span className="font-bold text-white">41</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">Gerakan terakhir</span>
                <span className="font-bold text-white">2026-11-29 {events[0]?.time}</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">File hari ini</span>
                <span className="font-bold text-white">551</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-white/60">Tulisan rekaman terakhir</span>
                <span className="font-bold text-white">{lastWriteSecAgo} detik lalu</span>
              </div>
            </div>

            {/* 10TB Harddisk Progress Bar */}
            <div className="mt-3 pt-3 border-t border-white/[0.08]">
              <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  style={{
                    width: `${Math.min(100, Math.max(8, Math.round(((diskTotalGb - diskFreeGb) / diskTotalGb) * 100)))}%`,
                  }}
                  className="h-full rounded-full bg-[#f59e0b]"
                />
              </div>
              <div className="mt-1.5 text-[11px] text-white/55">
                HDD {diskFreeGb.toLocaleString('id-ID')} GB bebas dari{' '}
                {diskTotalGb.toLocaleString('id-ID')} GB (Z:\Storage10T) · rekaman disimpan{' '}
                {retentionDays} hari
              </div>
            </div>

            {/* PTZ Home Save Row */}
            <div className="mt-4 flex items-center justify-between">
              <span className="text-xs text-white/65">Posisi depan PTZ</span>
              <button
                type="button"
                onClick={handleSaveAsHome}
                className="rounded-full border border-white/25 px-4 py-1.5 text-xs font-bold text-white hover:bg-white/10"
              >
                Simpan posisi sekarang
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setDraftZones(ignoreZones);
                setActiveModal('zone');
              }}
              className="mt-3 w-full rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] py-2.5 px-3.5 text-left text-xs font-semibold text-white/85"
            >
              Atur zona deteksi gerak...
            </button>

            <button
              type="button"
              onClick={() => setActiveModal(null)}
              className="mt-4 w-full rounded-xl bg-[#e5e7eb] hover:bg-white py-2.5 text-xs font-extrabold text-[#0b0d10]"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 3: PENGATURAN KONEKSI KAMERA LAN (RTSP / ONVIF / go2rtc)        */}
      {/* ===================================================================== */}
      {activeModal === 'camera_setup' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#161920] border border-white/15 p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-white">
                  Koneksi Kamera LAN & Relay go2rtc
                </h3>
                <p className="text-xs text-white/55 mt-0.5">
                  Saat kamera belum tersambung di jaringan lokal, dashboard berjalan dalam Mode
                  Simulasi Interaktif. Isi URL RTSP / WebSocket go2rtc di bawah saat kamera sudah
                  aktif di LAN.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-lg text-white/50 hover:text-white hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block text-white/70 font-semibold mb-1">Nama Kamera</label>
                <input
                  type="text"
                  value={activeChannel.name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setChannels((prev) =>
                      prev.map((c) => (c.id === activeChannel.id ? { ...c, name: val } : c))
                    );
                  }}
                  className="w-full rounded-xl bg-black/50 border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-white/70 font-semibold mb-1">
                    IP Kamera LAN (ONVIF)
                  </label>
                  <input
                    type="text"
                    value={activeChannel.onvifHost}
                    onChange={(e) => {
                      const val = e.target.value;
                      setChannels((prev) =>
                        prev.map((c) => (c.id === activeChannel.id ? { ...c, onvifHost: val } : c))
                      );
                    }}
                    placeholder="192.168.1.50"
                    className="w-full rounded-xl bg-black/50 border border-white/15 px-3 py-2 text-white font-mono focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="block text-white/70 font-semibold mb-1">
                    Port ONVIF / Codec
                  </label>
                  <input
                    type="number"
                    value={activeChannel.onvifPort}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 8000;
                      setChannels((prev) =>
                        prev.map((c) => (c.id === activeChannel.id ? { ...c, onvifPort: val } : c))
                      );
                    }}
                    className="w-full rounded-xl bg-black/50 border border-white/15 px-3 py-2 text-white font-mono focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-white/70 font-semibold mb-1">
                  RTSP Main Stream (2K / 1080p - Rekam ke Z:\Storage10T)
                </label>
                <input
                  type="text"
                  value={activeChannel.rtspMain}
                  onChange={(e) => {
                    const val = e.target.value;
                    setChannels((prev) =>
                      prev.map((c) => (c.id === activeChannel.id ? { ...c, rtspMain: val } : c))
                    );
                  }}
                  className="w-full rounded-xl bg-black/50 border border-white/15 px-3 py-2 text-white font-mono text-[11px] focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-white/70 font-semibold mb-1">
                  go2rtc MSE WebSocket URL (Kosongkan untuk Mode Simulasi)
                </label>
                <input
                  type="text"
                  value={activeChannel.go2rtcWsUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setChannels((prev) =>
                      prev.map((c) => (c.id === activeChannel.id ? { ...c, go2rtcWsUrl: val } : c))
                    );
                  }}
                  placeholder="wss://cctv.borneoetam.online/go2rtc/api/ws?src=h6c_mse"
                  className="w-full rounded-xl bg-black/50 border border-white/15 px-3 py-2 text-white font-mono text-[11px] focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="rounded-full bg-white/10 hover:bg-white/15 px-4 py-2 text-xs font-bold text-white"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  localStorage.setItem('borneo_nvr_channels_v1', JSON.stringify(channels));
                  fetch('/api/nvr/config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      camera_name: activeChannel.name,
                      rtsp_main: activeChannel.rtspMain,
                      rtsp_sub: activeChannel.rtspSub,
                      onvif_host: activeChannel.onvifHost,
                      onvif_port: activeChannel.onvifPort,
                      go2rtc_ws: activeChannel.go2rtcWsUrl,
                    }),
                  }).catch(() => {});
                  setActiveModal(null);
                  showSuccess('Konfigurasi kamera NVR berhasil disimpan di lokal & Homelab');
                }}
                className="rounded-full bg-[#e5e7eb] hover:bg-white px-5 py-2 text-xs font-extrabold text-[#0b0d10]"
              >
                Simpan Konfigurasi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CCTVNVRDashboard;
