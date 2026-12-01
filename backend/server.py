
from pathlib import Path
from uuid import uuid4, UUID
from datetime import datetime
from threading import Lock
import json
import shutil
import subprocess

from fastapi import FastAPI, HTTPException, UploadFile, File, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from main import process_video


# ============================================================
# DIRECTORIES
# ============================================================

PROJECT_ROOT = Path(__file__).resolve().parent.parent

INPUT_DIR = PROJECT_ROOT / "input"
UPLOAD_DIR = INPUT_DIR / "uploads"

OUTPUT_DIR = PROJECT_ROOT / "output"
ANALYSES_DIR = OUTPUT_DIR / "analyses"

SUMMARY_FILE = OUTPUT_DIR / "traffic_summary.json"
VIDEO_FILE = OUTPUT_DIR / "tracked_traffic_h264.mp4"

for directory in [UPLOAD_DIR, OUTPUT_DIR, ANALYSES_DIR]:
    directory.mkdir(parents=True, exist_ok=True)


# ============================================================
# CONFIGURATION
# ============================================================

MAX_UPLOAD_SIZE = 500 * 1024 * 1024

ALLOWED_EXTENSIONS = {
    ".mp4",
    ".avi",
    ".mov",
    ".mkv",
    ".m4v",
}

# ============================================================
# FFMPEG CONFIGURATION
# ============================================================

WINGET_FFMPEG_DIR = (
    Path.home()
    / "AppData"
    / "Local"
    / "Microsoft"
    / "WinGet"
    / "Packages"
    / "Gyan.FFmpeg.Shared_Microsoft.Winget.Source_8wekyb3d8bbwe"
)

# First check Windows PATH, then the Winget installation.
FFMPEG_CANDIDATES = list(
    WINGET_FFMPEG_DIR.glob("*/bin/ffmpeg.exe")
)

FFMPEG_PATH = shutil.which("ffmpeg")

if not FFMPEG_PATH:
    FFMPEG_PATH = next(
        (
            str(path)
            for path in FFMPEG_CANDIDATES
            if path.is_file()
        ),
        None,
    )
# In-memory job storage for the local prototype.
# A database/job queue will replace this for production.
JOBS = {}

JOBS_LOCK = Lock()


# ============================================================
# FASTAPI APPLICATION
# ============================================================

app = FastAPI(
    title="TrafficVision API",
    description="Smart Traffic Detection System - YOLO11 + ByteTrack",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ============================================================
# HELPER FUNCTIONS
# ============================================================

def get_job(job_id: str):
    with JOBS_LOCK:
        job = JOBS.get(job_id)

        if job is None:
            raise HTTPException(
                status_code=404,
                detail="Analysis job not found.",
            )

        return dict(job)


def update_job(job_id: str, updates: dict):
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(updates)


def find_uploaded_video(upload_id: str) -> Path:
    """
    Resolve an uploaded video using its UUID.
    Never accept an arbitrary filesystem path from the client.
    """

    try:
        normalized_id = UUID(hex=upload_id).hex
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Invalid upload ID.",
        )

    matching_files = list(
        UPLOAD_DIR.glob(f"{normalized_id}.*")
    )

    matching_files = [
        path
        for path in matching_files
        if path.is_file()
        and path.suffix.lower() in ALLOWED_EXTENSIONS
    ]

    if not matching_files:
        raise HTTPException(
            status_code=404,
            detail="Uploaded video not found.",
        )

    return matching_files[0]


def convert_video_to_h264(
    input_path: Path,
    output_path: Path,
):
    """
    Convert OpenCV MP4V output into browser-friendly H.264 MP4.
    """

    if not FFMPEG_PATH:
        raise RuntimeError(
            "FFmpeg was not found. Install FFmpeg and make sure "
            "it is available in your system PATH."
        )

    temporary_output = output_path.with_name(
        output_path.stem + "_temporary.mp4"
    )

    command = [
        FFMPEG_PATH,
        "-y",
        "-i", str(input_path),
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-an",
        str(temporary_output),
    ]

    result = subprocess.run(
        command,
        capture_output=True,
        text=True,
    )

    if result.returncode != 0:
        temporary_output.unlink(missing_ok=True)

        raise RuntimeError(
            "H.264 video conversion failed: "
            + result.stderr[-2000:]
        )

    if not temporary_output.exists():
        raise RuntimeError(
            "FFmpeg did not generate the converted video."
        )

    temporary_output.replace(output_path)

    # Remove the original MP4V video after successful conversion.
    input_path.unlink(missing_ok=True)


# ============================================================
# BACKGROUND ANALYSIS WORKER
# ============================================================

def run_analysis_job(
    job_id: str,
    input_video: Path,
):
    """
    Execute YOLO analysis in the background.
    """

    job_directory = ANALYSES_DIR / job_id

    job_directory.mkdir(
        parents=True,
        exist_ok=True,
    )

    raw_video = job_directory / "tracked_traffic_raw.mp4"
    final_video = job_directory / "tracked_traffic.mp4"

    summary_path = job_directory / "traffic_summary.json"
    csv_path = job_directory / "traffic_report.csv"

    try:

        update_job(
            job_id,
            {
                "status": "processing",
                "progress": 0,
                "message": "Starting YOLO11 analysis...",
                "started_at": datetime.now().isoformat(),
            },
        )

        # -----------------------------------------------
        # Progress callback
        # -----------------------------------------------

        def progress_callback(progress_data: dict):

            update_job(
                job_id,
                {
                    "progress": progress_data.get(
                        "progress", 0
                    ),
                    "processed_frames": progress_data.get(
                        "processed_frames", 0
                    ),
                    "total_frames": progress_data.get(
                        "total_frames", 0
                    ),
                    "vehicles_detected": progress_data.get(
                        "vehicles_detected", 0
                    ),
                    "message": progress_data.get(
                        "message", "Processing video..."
                    ),
                },
            )

        # -----------------------------------------------
        # Run detection pipeline
        # -----------------------------------------------

        summary = process_video(
            input_video=input_video,
            output_video=raw_video,
            summary_file=summary_path,
            csv_file=csv_path,
            progress_callback=progress_callback,
        )

        # -----------------------------------------------
        # Convert annotated video to H.264
        # -----------------------------------------------

        update_job(
            job_id,
            {
                "status": "converting",
                "progress": 100,
                "message": "Converting video for browser playback...",
            },
        )

        convert_video_to_h264(
            input_path=raw_video,
            output_path=final_video,
        )

        # -----------------------------------------------
        # Mark job as completed
        # -----------------------------------------------

        update_job(
            job_id,
            {
                "status": "completed",
                "progress": 100,
                "message": "Analysis completed successfully.",
                "completed_at": datetime.now().isoformat(),
                "total_unique_vehicles": summary[
                    "total_unique_vehicles"
                ],
                "results": {
                    "summary": f"/api/jobs/{job_id}/summary",
                    "video": f"/api/jobs/{job_id}/video",
                    "csv": f"/api/jobs/{job_id}/csv",
                },
            },
        )

        print(f"\nJob completed successfully: {job_id}")

    except Exception as error:

        print(f"\nJob failed: {job_id}")
        print(str(error))

        update_job(
            job_id,
            {
                "status": "failed",
                "message": "Analysis failed.",
                "error": str(error),
                "failed_at": datetime.now().isoformat(),
            },
        )


# ============================================================
# GENERAL ENDPOINTS
# ============================================================

@app.get("/")
def root():

    return {
        "project": "TrafficVision",
        "message": "Smart Traffic Detection API is running",
        "version": "2.0.0",
        "docs": "/docs",
    }


@app.get("/api/health")
def health_check():

    return {
        "status": "online",
        "backend": "FastAPI",
        "model": "YOLO11n",
        "tracker": "ByteTrack",
        "ffmpeg_available": FFMPEG_PATH is not None,
    }


@app.get("/api/status")
def get_output_status():

    return {
        "summary_available": SUMMARY_FILE.exists(),
        "video_available": VIDEO_FILE.exists(),
        "upload_directory": str(UPLOAD_DIR),
        "analyses_directory": str(ANALYSES_DIR),
    }


# ============================================================
# VIDEO UPLOAD
# ============================================================

@app.post("/api/upload")
async def upload_video(file: UploadFile = File(...)):

    original_filename = Path(
        file.filename or ""
    ).name

    extension = Path(
        original_filename
    ).suffix.lower()

    if not original_filename:
        raise HTTPException(
            status_code=400,
            detail="No filename was provided.",
        )

    if extension not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=(
                "Unsupported video format. "
                "Use MP4, AVI, MOV, MKV, or M4V."
            ),
        )

    upload_id = uuid4().hex

    stored_filename = f"{upload_id}{extension}"

    destination = UPLOAD_DIR / stored_filename

    total_size = 0
    chunk_size = 1024 * 1024

    try:

        with open(destination, "wb") as output_file:

            while True:

                chunk = await file.read(chunk_size)

                if not chunk:
                    break

                total_size += len(chunk)

                if total_size > MAX_UPLOAD_SIZE:

                    raise HTTPException(
                        status_code=413,
                        detail=(
                            "Video exceeds maximum upload "
                            "size of 500 MB."
                        ),
                    )

                output_file.write(chunk)

    except HTTPException:

        destination.unlink(missing_ok=True)
        raise

    except Exception:

        destination.unlink(missing_ok=True)

        raise HTTPException(
            status_code=500,
            detail="An error occurred while saving the video.",
        )

    finally:
        await file.close()

    if total_size == 0:

        destination.unlink(missing_ok=True)

        raise HTTPException(
            status_code=400,
            detail="The uploaded video is empty.",
        )

    return {
        "success": True,
        "message": "Video uploaded successfully.",
        "upload_id": upload_id,
        "original_filename": original_filename,
        "stored_filename": stored_filename,
        "size_bytes": total_size,
        "size_mb": round(
            total_size / (1024 * 1024), 2
        ),
    }


# ============================================================
# START ANALYSIS
# ============================================================

@app.post("/api/analyze/{upload_id}")
def start_analysis(
    upload_id: str,
    background_tasks: BackgroundTasks,
):

    input_video = find_uploaded_video(upload_id)

    if not FFMPEG_PATH:
        raise HTTPException(
            status_code=500,
            detail=(
                "FFmpeg is not available. "
                "Install FFmpeg and restart the backend."
            ),
        )

    job_id = uuid4().hex

    job_data = {
        "job_id": job_id,
        "upload_id": upload_id,
        "filename": input_video.name,
        "status": "queued",
        "progress": 0,
        "processed_frames": 0,
        "total_frames": 0,
        "vehicles_detected": 0,
        "total_unique_vehicles": 0,
        "message": "Analysis job queued.",
        "created_at": datetime.now().isoformat(),
        "started_at": None,
        "completed_at": None,
        "failed_at": None,
        "error": None,
        "results": None,
    }

    with JOBS_LOCK:
        JOBS[job_id] = job_data

    background_tasks.add_task(
        run_analysis_job,
        job_id,
        input_video,
    )

    return {
        "success": True,
        "message": "Analysis started successfully.",
        "job": job_data,
        "status_url": f"/api/jobs/{job_id}",
    }


# ============================================================
# JOB STATUS
# ============================================================

@app.get("/api/jobs")
def list_jobs():

    with JOBS_LOCK:
        return {
            "jobs": [
                dict(job)
                for job in JOBS.values()
            ]
        }


@app.get("/api/jobs/{job_id}")
def get_job_status(job_id: str):

    return get_job(job_id)


# ============================================================
# JOB RESULTS
# ============================================================

@app.get("/api/jobs/{job_id}/summary")
def get_job_summary(job_id: str):

    job = get_job(job_id)

    if job["status"] != "completed":
        raise HTTPException(
            status_code=409,
            detail="Analysis has not completed yet.",
        )

    summary_path = (
        ANALYSES_DIR
        / job_id
        / "traffic_summary.json"
    )

    if not summary_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Analysis summary not found.",
        )

    with open(
        summary_path,
        "r",
        encoding="utf-8",
    ) as file:

        return json.load(file)


@app.get("/api/jobs/{job_id}/video")
def get_job_video(job_id: str):

    job = get_job(job_id)

    if job["status"] != "completed":
        raise HTTPException(
            status_code=409,
            detail="Annotated video is not ready yet.",
        )

    video_path = (
        ANALYSES_DIR
        / job_id
        / "tracked_traffic.mp4"
    )

    if not video_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Annotated video not found.",
        )

    return FileResponse(
        path=video_path,
        media_type="video/mp4",
        headers={
            "Content-Disposition": (
                'inline; filename="tracked_traffic.mp4"'
            )
        },
    )


@app.get("/api/jobs/{job_id}/csv")
def get_job_csv(job_id: str):

    job = get_job(job_id)

    if job["status"] != "completed":
        raise HTTPException(
            status_code=409,
            detail="CSV report is not ready yet.",
        )

    csv_path = (
        ANALYSES_DIR
        / job_id
        / "traffic_report.csv"
    )

    if not csv_path.exists():
        raise HTTPException(
            status_code=404,
            detail="CSV report not found.",
        )

    return FileResponse(
        path=csv_path,
        media_type="text/csv",
        filename="traffic_report.csv",
    )


# ============================================================
# LEGACY DEFAULT RESULTS
# ============================================================

@app.get("/api/summary")
def get_traffic_summary():

    if not SUMMARY_FILE.exists():
        raise HTTPException(
            status_code=404,
            detail="Default traffic summary not found.",
        )

    with open(
        SUMMARY_FILE,
        "r",
        encoding="utf-8",
    ) as file:

        return json.load(file)


@app.get("/api/video")
def get_tracked_video():

    if not VIDEO_FILE.exists():
        raise HTTPException(
            status_code=404,
            detail="Default tracked video not found.",
        )

    return FileResponse(
        path=VIDEO_FILE,
        media_type="video/mp4",
        headers={
            "Content-Disposition": (
                'inline; filename="tracked_traffic.mp4"'
            )
        },
    )
