import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  CarFront,
  Clock3,
  Download,
  Gauge,
  RefreshCw,
  Truck,
  BusFront,
  Bike,
  Video,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Pie,
  PieChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  getTrafficSummary,
  getBackendHealth,
  getTrackedVideoUrl,
  startAnalysis,
  getAnalysisJob,
  getAnalysisSummary,
  getJobVideoUrl,
  downloadJobCSV,
} from "./api";

import "./App.css";
import VideoUpload from "./components/VideoUpload";

const EMPTY_SUMMARY = {
  project: "TrafficVision",
  model: "YOLO11n",
  tracker: "ByteTrack",
  generated_at: null,
  video: {},
  processing: {},
  total_unique_vehicles: 0,
  vehicle_counts: { car: 0, motorcycle: 0, bus: 0, truck: 0 },
  timeline: [],
  recent_activities: [],
};

const VEHICLE_COLORS = {
  cars: "#8b7cff",
  trucks: "#35c9a5",
  buses: "#f5b85c",
  motorcycles: "#ed729c",
};

const VEHICLE_ICONS = {
  car: CarFront,
  truck: Truck,
  bus: BusFront,
  motorcycle: Bike,
};

function formatDuration(seconds = 0) {
  if (!Number.isFinite(seconds)) return "—";
  return `${seconds.toFixed(2)}s`;
}

function formatGeneratedAt(value) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Not available";

  return date.toLocaleString();
}

function downloadCSV(summary) {
  if (!summary) return;

  const rows = [
    ["Metric", "Value"],
    ["Total Unique Vehicles", summary.total_unique_vehicles],
    ["Cars", summary.vehicle_counts?.car ?? 0],
    ["Trucks", summary.vehicle_counts?.truck ?? 0],
    ["Buses", summary.vehicle_counts?.bus ?? 0],
    ["Motorcycles", summary.vehicle_counts?.motorcycle ?? 0],
    ["Processed Frames", summary.processing?.processed_frames ?? 0],
    ["Total Frames", summary.processing?.total_frames ?? 0],
    ["Processing FPS", summary.processing?.processing_fps ?? 0],
    [
      "Processing Time (seconds)",
      summary.processing?.processing_time_seconds ?? 0,
    ],
  ];

  const csv = rows
    .map((row) =>
      row
        .map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`)
        .join(","),
    )
    .join("\n");

  const blob = new Blob(["\uFEFF" + csv], {
    type: "text/csv;charset=utf-8;",
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "trafficvision_summary.csv";
  link.click();

  URL.revokeObjectURL(url);
}

function StatCard({ label, value, detail, icon: Icon, accent }) {
  return (
    <motion.div
      className="stat-card"
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
    >
      <div className="stat-card-top">
        <span>{label}</span>
        <div className={`stat-icon ${accent}`}>
          <Icon size={19} />
        </div>
      </div>

      <div className="stat-value">{value}</div>
      <div className="stat-detail">{detail}</div>
    </motion.div>
  );
}

function App() {
  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [backendOnline, setBackendOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [analysisJob, setAnalysisJob] = useState(null);
  const [analysisError, setAnalysisError] = useState("");
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const [activeJobId, setActiveJobId] = useState(null);

  async function loadDashboard() {
    setLoading(true);
    setError("");

    const [summaryResult, healthResult] = await Promise.allSettled([
      getTrafficSummary(),
      getBackendHealth(),
    ]);

    if (healthResult.status === "fulfilled") {
      setBackendOnline(healthResult.value.status === "online");
    } else {
      setBackendOnline(false);
      setError(
        healthResult.reason?.message ||
          "Unable to connect to the TrafficVision backend.",
      );
    }

    if (summaryResult.status === "fulfilled") {
      setSummary(summaryResult.value);
    }

    setLoading(false);
  }

  async function handleStartAnalysis(uploadResult) {
    if (!uploadResult?.upload_id || startingAnalysis) return;

    setStartingAnalysis(true);
    setAnalysisError("");
    setAnalysisJob(null);
    setActiveJobId(null);

    try {
      const response = await startAnalysis(uploadResult.upload_id);
      setAnalysisJob(response.job);
    } catch (err) {
      setAnalysisError(err.message || "Unable to start video analysis.");
    } finally {
      setStartingAnalysis(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  // Poll the backend while the analysis job is queued, processing, or converting.
  useEffect(() => {
    const jobId = analysisJob?.job_id;

    if (!jobId || ["completed", "failed"].includes(analysisJob.status)) {
      return undefined;
    }

    let cancelled = false;
    let requestInProgress = false;

    async function pollJob() {
      if (requestInProgress || cancelled) return;
      requestInProgress = true;

      try {
        const updatedJob = await getAnalysisJob(jobId);

        if (cancelled) return;
        if (updatedJob.status === "completed") {
          const latestSummary = await getAnalysisSummary(jobId);

          if (!cancelled) {
            setSummary(latestSummary);
            setActiveJobId(jobId);
            setAnalysisError("");
            setAnalysisJob(updatedJob);
          }
        } else {
          if (updatedJob.status === "failed") {
            setAnalysisError(
              updatedJob.error ||
                updatedJob.message ||
                "The analysis job failed.",
            );
          }
          setAnalysisJob(updatedJob);
        }
      } catch (err) {
        if (!cancelled) {
          setAnalysisError(
            err.message || "Unable to retrieve analysis progress.",
          );
        }
      } finally {
        requestInProgress = false;
      }
    }

    pollJob();
    const intervalId = window.setInterval(pollJob, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [analysisJob?.job_id, analysisJob?.status]);

  const vehicleData = useMemo(() => {
    if (!summary?.vehicle_counts) return [];

    const counts = summary.vehicle_counts;

    return [
      {
        name: "Cars",
        value: counts.car ?? 0,
        color: VEHICLE_COLORS.cars,
      },
      {
        name: "Trucks",
        value: counts.truck ?? 0,
        color: VEHICLE_COLORS.trucks,
      },
      {
        name: "Buses",
        value: counts.bus ?? 0,
        color: VEHICLE_COLORS.buses,
      },
      {
        name: "Motorcycles",
        value: counts.motorcycle ?? 0,
        color: VEHICLE_COLORS.motorcycles,
      },
    ];
  }, [summary]);

  const timelineData = summary?.timeline ?? [];
  const recentActivities = summary?.recent_activities ?? [];

  if (loading) {
    return (
      <div className="app-loading">
        <div className="loading-logo">TV</div>
        <div className="loading-spinner" />
        <h2>Connecting to TrafficVision</h2>
        <p>Loading traffic analytics from your Python backend...</p>
      </div>
    );
  }

  const processing = summary.processing ?? {};
  const video = summary.video ?? {};

  return (
    <div className="traffic-app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">TV</div>
          <div>
            <h1>TrafficVision</h1>
            <span>INTELLIGENT TRAFFIC SYSTEM</span>
          </div>
        </div>

        <div className="sidebar-label">WORKSPACE</div>

        <nav className="sidebar-nav">
          <a className="nav-link active" href="#overview">
            <Activity size={18} />
            Overview
          </a>
          <a className="nav-link" href="#monitoring">
            <Video size={18} />
            Monitoring
          </a>
          <a className="nav-link" href="#analytics">
            <Gauge size={18} />
            Analytics
          </a>
          <a className="nav-link" href="#reports">
            <Download size={18} />
            Reports
          </a>
        </nav>

        <div className="sidebar-bottom">
          <div className="system-card">
            <div className="system-card-heading">
              <span className="online-dot" />
              SYSTEM STATUS
            </div>
            <strong>{backendOnline ? "Operational" : "Offline"}</strong>
            <p>YOLO11n · ByteTrack</p>
            <div className="system-progress">
              <span />
            </div>
          </div>

          <div className="sidebar-footer">
            <span>TRAFFICVISION</span>
            <span>VERSION 1.0.0</span>
          </div>
        </div>
      </aside>

      <main className="main-content" id="overview">
        <VideoUpload
          onStartAnalysis={handleStartAnalysis}
          analysisJob={analysisJob}
          startingAnalysis={startingAnalysis}
        />

        {(error || analysisError) && (
          <div className="dashboard-alert">
            <AlertCircle size={17} />
            <span>{analysisError || error}</span>
          </div>
        )}

        {analysisJob && (
          <section className="analysis-job-panel">
            <div className="analysis-job-top">
              <div>
                <span className="panel-kicker">ANALYSIS JOB</span>
                <h3>
                  {analysisJob.status === "completed"
                    ? "Analysis completed"
                    : analysisJob.status === "failed"
                      ? "Analysis failed"
                      : "Video analysis in progress"}
                </h3>
                <p>{analysisJob.message}</p>
              </div>
              <span className={`job-status job-${analysisJob.status}`}>
                {analysisJob.status}
              </span>
            </div>

            <div className="job-progress-track">
              <div
                style={{
                  width: `${Math.max(0, Math.min(100, analysisJob.progress || 0))}%`,
                }}
              />
            </div>

            <div className="job-progress-meta">
              <strong>{Math.round(analysisJob.progress || 0)}%</strong>
              <span>
                {analysisJob.processed_frames || 0} /{" "}
                {analysisJob.total_frames || 0} frames
              </span>
              <span>{analysisJob.vehicles_detected || 0} tracked vehicles</span>
            </div>

            {analysisJob.status === "completed" && (
              <div className="job-complete-note">
                Results are loaded into the dashboard below.
              </div>
            )}
          </section>
        )}
        <header className="topbar">
          <div>
            <div className="breadcrumb">Workspace / Overview</div>
            <h2>Traffic Overview</h2>
          </div>

          <div className="topbar-actions">
            <div className="connection-status">
              {backendOnline ? <Wifi size={15} /> : <WifiOff size={15} />}
              <span>{backendOnline ? "Backend connected" : "Offline"}</span>
            </div>

            <button
              className="icon-button"
              onClick={loadDashboard}
              title="Refresh dashboard"
            >
              <RefreshCw size={17} />
            </button>

            <button
              className="primary-button"
              onClick={() =>
                activeJobId ? downloadJobCSV(activeJobId) : downloadCSV(summary)
              }
            >
              <Download size={16} />
              Export report
            </button>
          </div>
        </header>

        <section className="welcome-section">
          <div>
            <div className="eyebrow">
              <span className="eyebrow-line" />
              COMPUTER VISION ANALYTICS
            </div>
            <h1>
              Understand traffic.
              <br />
              <span>See the bigger picture.</span>
            </h1>
            <p>
              Real vehicle detection and tracking insights, powered by YOLO11
              and ByteTrack.
            </p>
          </div>

          <div className="session-card">
            <span className="session-label">LATEST ANALYSIS</span>
            <strong>
              {analysisJob?.status === "processing" ||
              analysisJob?.status === "queued" ||
              analysisJob?.status === "converting"
                ? "Processing"
                : analysisJob?.status === "failed"
                  ? "Failed"
                  : "Completed"}
            </strong>
            <span>{formatGeneratedAt(summary.generated_at)}</span>
            <div className="session-model">
              <span>{summary.model || "YOLO11n"}</span>
              <span>{summary.tracker || "ByteTrack"}</span>
            </div>
          </div>
        </section>

        <section className="stats-grid">
          <StatCard
            label="Unique Vehicles"
            value={summary.total_unique_vehicles ?? 0}
            detail="Distinct tracking IDs detected"
            icon={CarFront}
            accent="purple"
          />
          <StatCard
            label="Processing Speed"
            value={`${processing.processing_fps ?? 0}`}
            detail="Frames processed per second"
            icon={Gauge}
            accent="green"
          />
          <StatCard
            label="Frames Processed"
            value={processing.processed_frames ?? 0}
            detail={`Out of ${processing.total_frames ?? 0} total frames`}
            icon={Activity}
            accent="orange"
          />
          <StatCard
            label="Processing Time"
            value={formatDuration(processing.processing_time_seconds)}
            detail="Total analysis duration"
            icon={Clock3}
            accent="pink"
          />
        </section>

        <section className="analytics-grid" id="analytics">
          <div className="panel timeline-panel">
            <div className="panel-header">
              <div>
                <span className="panel-kicker">TRAFFIC ACTIVITY</span>
                <h3>Vehicle timeline</h3>
              </div>
              <span className="panel-tag">1-second intervals</span>
            </div>

            {timelineData.length > 0 ? (
              <div className="chart-area">
                <ResponsiveContainer width="100%" height={280}>
                  <AreaChart
                    data={timelineData}
                    margin={{ top: 12, right: 12, left: -18, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient
                        id="vehicleGradient"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor="#8b7cff"
                          stopOpacity={0.35}
                        />
                        <stop
                          offset="100%"
                          stopColor="#8b7cff"
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>

                    <CartesianGrid
                      stroke="#252638"
                      strokeDasharray="4 5"
                      vertical={false}
                    />

                    <XAxis
                      dataKey="time"
                      tick={{ fill: "#77798e", fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />

                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: "#77798e", fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />

                    <Tooltip
                      contentStyle={{
                        background: "#171827",
                        border: "1px solid #303147",
                        borderRadius: "10px",
                        color: "#fff",
                      }}
                    />

                    <Area
                      type="monotone"
                      dataKey="vehicles"
                      name="Tracked vehicles"
                      stroke="#9b8cff"
                      strokeWidth={2.5}
                      fill="url(#vehicleGradient)"
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="empty-chart">
                No timeline data is available for this analysis.
              </div>
            )}
          </div>

          <div className="panel distribution-panel">
            <div className="panel-header">
              <div>
                <span className="panel-kicker">VEHICLE CLASSIFICATION</span>
                <h3>Vehicle distribution</h3>
              </div>
            </div>

            <div className="donut-wrap">
              <ResponsiveContainer width="100%" height={205}>
                <PieChart>
                  <Pie
                    data={vehicleData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={62}
                    outerRadius={88}
                    paddingAngle={4}
                    stroke="none"
                  >
                    {vehicleData.map((item) => (
                      <Cell key={item.name} fill={item.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      background: "#171827",
                      border: "1px solid #303147",
                      borderRadius: "10px",
                      color: "#fff",
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>

              <div className="donut-center">
                <strong>{summary.total_unique_vehicles ?? 0}</strong>
                <span>VEHICLES</span>
              </div>
            </div>

            <div className="legend-list">
              {vehicleData.map((item) => (
                <div className="legend-row" key={item.name}>
                  <div className="legend-name">
                    <span
                      className="legend-dot"
                      style={{ background: item.color }}
                    />
                    {item.name}
                  </div>
                  <strong>{item.value}</strong>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="monitoring-grid" id="monitoring">
          <div className="panel video-panel">
            <div className="panel-header">
              <div>
                <span className="panel-kicker">PROCESSED FOOTAGE</span>
                <h3>Tracking playback</h3>
              </div>
              <span className="panel-tag video-tag">
                <span className="online-dot" />
                READY
              </span>
            </div>

            <video
              className="tracked-video"
              src={
                activeJobId ? getJobVideoUrl(activeJobId) : getTrackedVideoUrl()
              }
              controls
              preload="metadata"
            >
              Your browser does not support HTML video.
            </video>

            <div className="video-details">
              <div>
                <span>Resolution</span>
                <strong>
                  {video.width ?? "—"} × {video.height ?? "—"}
                </strong>
              </div>
              <div>
                <span>Source FPS</span>
                <strong>{video.fps ?? "—"}</strong>
              </div>
              <div>
                <span>Detection model</span>
                <strong>{summary.model || "YOLO11n"}</strong>
              </div>
            </div>
          </div>

          <div className="panel performance-panel">
            <div className="panel-header">
              <div>
                <span className="panel-kicker">PROCESSING ENGINE</span>
                <h3>System performance</h3>
              </div>
              <div className="performance-icon">
                <Gauge size={20} />
              </div>
            </div>

            <div className="performance-main">
              <span>Average processing speed</span>
              <strong>{processing.processing_fps ?? 0} FPS</strong>
              <div className="performance-bar">
                <span
                  style={{
                    width: `${Math.min(
                      ((processing.processing_fps ?? 0) / 30) * 100,
                      100,
                    )}%`,
                  }}
                />
              </div>
              <small>Measured against a 30 FPS reference</small>
            </div>

            <div className="performance-details">
              <div>
                <span>Detection</span>
                <strong>{summary.model || "YOLO11n"}</strong>
              </div>
              <div>
                <span>Tracking</span>
                <strong>{summary.tracker || "ByteTrack"}</strong>
              </div>
              <div>
                <span>Processed frames</span>
                <strong>{processing.processed_frames ?? 0}</strong>
              </div>
              <div>
                <span>Processing duration</span>
                <strong>
                  {formatDuration(processing.processing_time_seconds)}
                </strong>
              </div>
            </div>
          </div>
        </section>

        <section className="panel activity-panel" id="reports">
          <div className="panel-header">
            <div>
              <span className="panel-kicker">TRACKING LOG</span>
              <h3>Recently detected vehicles</h3>
            </div>
            <span className="panel-tag">{recentActivities.length} records</span>
          </div>

          {recentActivities.length > 0 ? (
            <div className="activity-table-wrap">
              <table className="activity-table">
                <thead>
                  <tr>
                    <th>TRACKING ID</th>
                    <th>VEHICLE TYPE</th>
                    <th>FIRST SEEN</th>
                    <th>VIDEO TIME</th>
                  </tr>
                </thead>
                <tbody>
                  {recentActivities.map((activity) => {
                    const Icon =
                      VEHICLE_ICONS[activity.vehicle_type] || CarFront;

                    return (
                      <tr key={`${activity.track_id}-${activity.frame}`}>
                        <td>
                          <span className="tracking-id">
                            #{activity.track_id}
                          </span>
                        </td>
                        <td>
                          <span className="vehicle-type">
                            <Icon size={16} />
                            {activity.vehicle_type}
                          </span>
                        </td>
                        <td>{activity.time}</td>
                        <td>
                          {Number.isFinite(activity.frame) && video.fps
                            ? `${(activity.frame / video.fps).toFixed(2)}s`
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-chart">
              No recent vehicle records are available.
            </div>
          )}
        </section>

        <footer className="dashboard-footer">
          <span>TRAFFICVISION © 2026</span>
          <span>YOLO11 + BYTE TRACK · COMPUTER VISION PROJECT</span>
          <span>
            <ArrowUpRight size={13} />
            Analytics generated from processed video
          </span>
        </footer>
      </main>
    </div>
  );
}

export default App;
