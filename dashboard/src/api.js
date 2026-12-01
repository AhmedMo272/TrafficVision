const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";
  
async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, options);

  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new Error(
      data?.detail || `Request failed (${response.status})`,
    );
  }

  return data;
}

export function getTrafficSummary() {
  return apiRequest("/api/summary");
}

export function getBackendHealth() {
  return apiRequest("/api/health");
}

export function startAnalysis(uploadId) {
  return apiRequest(`/api/analyze/${encodeURIComponent(uploadId)}`, {
    method: "POST",
  });
}

export function getAnalysisJob(jobId) {
  return apiRequest(`/api/jobs/${encodeURIComponent(jobId)}`);
}

export function getAnalysisSummary(jobId) {
  return apiRequest(`/api/jobs/${encodeURIComponent(jobId)}/summary`);
}

export function getTrackedVideoUrl() {
  return `${API_BASE_URL}/api/video`;
}

export function getJobVideoUrl(jobId) {
  return `${API_BASE_URL}/api/jobs/${encodeURIComponent(jobId)}/video`;
}

export function getJobCSVUrl(jobId) {
  return `${API_BASE_URL}/api/jobs/${encodeURIComponent(jobId)}/csv`;
}

export function downloadJobCSV(jobId) {
  const link = document.createElement("a");
  link.href = getJobCSVUrl(jobId);
  link.download = "traffic_report.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
}
