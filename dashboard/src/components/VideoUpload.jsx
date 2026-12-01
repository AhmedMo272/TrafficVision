import { useRef, useState } from "react";
import {
  UploadCloud,
  FileVideo,
  X,
  CheckCircle2,
  AlertCircle,
  LoaderCircle,
  Film,
  HardDrive,
  Play,
  Activity,
} from "lucide-react";
import "./VideoUpload.css";

const API_URL = "http://127.0.0.1:8000/api/upload";
const MAX_SIZE = 500 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [".mp4", ".avi", ".mov", ".mkv", ".m4v"];

export default function VideoUpload({
  onStartAnalysis,
  analysisJob,
  startingAnalysis,
}) {
  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadResult, setUploadResult] = useState(null);
  const [error, setError] = useState("");

  function validateFile(file) {
    if (!file) return "Please select a video.";
    const extension = "." + file.name.split(".").pop().toLowerCase();

    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      return "Unsupported format. Please select MP4, AVI, MOV, MKV, or M4V.";
    }
    if (file.size > MAX_SIZE) {
      return "The maximum allowed video size is 500 MB.";
    }
    if (file.size === 0) return "This file is empty.";
    return "";
  }

  function selectFile(file) {
    setError("");
    setUploadResult(null);
    setProgress(0);
    const validationError = validateFile(file);

    if (validationError) {
      setSelectedFile(null);
      setError(validationError);
      return;
    }
    setSelectedFile(file);
  }

  function handleFileInput(event) {
    selectFile(event.target.files?.[0]);
    event.target.value = "";
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragging(false);
    selectFile(event.dataTransfer.files?.[0]);
  }

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / 1024).toFixed(2)} KB`;
  }

  function uploadFile() {
    if (!selectedFile || uploading) return;

    setError("");
    setUploadResult(null);
    setProgress(0);
    setUploading(true);

    const formData = new FormData();
    formData.append("file", selectedFile);
    const xhr = new XMLHttpRequest();

    xhr.open("POST", API_URL);
    xhr.responseType = "json";

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        setProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      setUploading(false);
      const response = xhr.response;

      if (xhr.status >= 200 && xhr.status < 300 && response?.success) {
        setProgress(100);
        setUploadResult(response);
      } else {
        setError(
          response?.detail || `Upload failed. Server returned ${xhr.status}.`,
        );
      }
    };

    xhr.onerror = () => {
      setUploading(false);
      setError(
        "Could not connect to FastAPI. Check that the backend is running.",
      );
    };

    xhr.onabort = () => {
      setUploading(false);
      setError("Upload was cancelled.");
    };

    xhr.send(formData);
  }

  function clearFile() {
    if (uploading) return;
    setSelectedFile(null);
    setUploadResult(null);
    setError("");
    setProgress(0);
  }

  const currentJob =
    analysisJob?.upload_id === uploadResult?.upload_id ? analysisJob : null;

  const jobInProgress =
    currentJob &&
    ["queued", "processing", "converting"].includes(currentJob.status);

  return (
    <section className="upload-section" id="upload">
      <div className="upload-heading">
        <div>
          <div className="upload-eyebrow">
            <span />
            VIDEO INPUT
          </div>
          <h2>Upload your traffic footage</h2>
          <p>
            Select a traffic video and prepare it for intelligent vehicle
            detection and tracking.
          </p>
        </div>
        <div className="upload-heading-icon">
          <Film size={25} />
        </div>
      </div>

      <div
        className={`upload-dropzone ${dragging ? "dragging" : ""} ${selectedFile ? "has-file" : ""}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setDragging(false);
        }}
        onDrop={handleDrop}
      >
        {!selectedFile ? (
          <>
            <div className="upload-cloud-icon">
              <UploadCloud size={34} />
            </div>
            <h3>Drag and drop your video here</h3>
            <p>or browse files from your computer</p>
            <button
              type="button"
              className="browse-button"
              onClick={() => fileInputRef.current?.click()}
            >
              Browse videos
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp4,.avi,.mov,.mkv,.m4v,video/*"
              hidden
              onChange={handleFileInput}
            />
            <div className="upload-formats">
              <span>MP4</span>
              <span>AVI</span>
              <span>MOV</span>
              <span>MKV</span>
              <span>MAX 500 MB</span>
            </div>
          </>
        ) : (
          <div className="selected-file">
            <div className="selected-file-icon">
              <FileVideo size={29} />
            </div>
            <div className="selected-file-info">
              <strong>{selectedFile.name}</strong>
              <span>{formatSize(selectedFile.size)}</span>
            </div>
            {!uploading && (
              <button
                className="remove-file-button"
                type="button"
                onClick={clearFile}
                aria-label="Remove selected video"
              >
                <X size={18} />
              </button>
            )}
          </div>
        )}
      </div>

      {selectedFile && (
        <div className="upload-file-details">
          <div>
            <HardDrive size={15} />
            <span>File size</span>
            <strong>{formatSize(selectedFile.size)}</strong>
          </div>
          <div>
            <FileVideo size={15} />
            <span>Format</span>
            <strong>{selectedFile.name.split(".").pop().toUpperCase()}</strong>
          </div>
        </div>
      )}

      {uploading && (
        <div className="upload-progress-card">
          <div className="upload-progress-heading">
            <span>Uploading video...</span>
            <strong>{progress}%</strong>
          </div>
          <div className="upload-progress-track">
            <div style={{ width: `${progress}%` }} />
          </div>
          <span className="upload-progress-caption">
            Please keep this page open while the upload completes.
          </span>
        </div>
      )}

      {error && (
        <div className="upload-message upload-error">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      {uploadResult && (
        <div className="upload-message upload-success">
          <CheckCircle2 size={19} />
          <div>
            <strong>Video uploaded successfully!</strong>
            <span>Upload ID: {uploadResult.upload_id}</span>
            <span>Stored file: {uploadResult.stored_filename}</span>
          </div>
        </div>
      )}

      {currentJob && (
        <div className={`analysis-progress-card ${currentJob.status}`}>
          <div className="analysis-progress-heading">
            <div>
              <Activity size={16} />
              <strong>Analysis {currentJob.status}</strong>
            </div>
            <strong>{Math.round(currentJob.progress || 0)}%</strong>
          </div>
          <div className="upload-progress-track">
            <div
              style={{
                width: `${Math.max(0, Math.min(100, currentJob.progress || 0))}%`,
              }}
            />
          </div>
          <p>{currentJob.message}</p>
          <div className="analysis-progress-meta">
            <span>
              {currentJob.processed_frames || 0} /{" "}
              {currentJob.total_frames || 0} frames
            </span>
            <span>{currentJob.vehicles_detected || 0} tracked vehicles</span>
          </div>
          {currentJob.status === "completed" && (
            <span className="analysis-finished">
              <CheckCircle2 size={15} /> Results are ready in the dashboard.
            </span>
          )}
          {currentJob.status === "failed" && currentJob.error && (
            <span className="analysis-failed">
              <AlertCircle size={15} /> {currentJob.error}
            </span>
          )}
        </div>
      )}

      <div className="upload-actions">
        <div className="upload-security-note">
          <HardDrive size={14} />
          Files are stored on your backend server.
        </div>
        {!uploadResult ? (
          <button
            type="button"
            className="upload-submit-button"
            disabled={!selectedFile || uploading}
            onClick={uploadFile}
          >
            {uploading ? (
              <>
                <LoaderCircle className="upload-spinner" size={17} />
                Uploading...
              </>
            ) : (
              <>
                <UploadCloud size={17} />
                Upload video
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            className="upload-submit-button analyze-submit-button"
            disabled={
              startingAnalysis ||
              Boolean(jobInProgress) ||
              currentJob?.status === "completed"
            }
            onClick={() => onStartAnalysis?.(uploadResult)}
          >
            {startingAnalysis || jobInProgress ? (
              <>
                <LoaderCircle className="upload-spinner" size={17} />
                Analysis running...
              </>
            ) : currentJob?.status === "completed" ? (
              <>
                <CheckCircle2 size={17} />
                Analysis complete
              </>
            ) : (
              <>
                <Play size={17} />
                Start Analysis
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
}
