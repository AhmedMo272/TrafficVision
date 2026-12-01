
from pathlib import Path
from datetime import datetime
import csv
import json
import time

import cv2
from ultralytics import YOLO


# ============================================================
# PROJECT CONFIGURATION
# ============================================================

PROJECT_ROOT = Path(__file__).resolve().parent

MODEL_PATH = PROJECT_ROOT / "models" / "yolo11n.pt"

# Fallback: allow the model to be loaded from the project root
if not MODEL_PATH.exists():
    MODEL_PATH = PROJECT_ROOT / "yolo11n.pt"

DEFAULT_INPUT = PROJECT_ROOT / "input" / "traffic_video.mp4"
DEFAULT_OUTPUT = PROJECT_ROOT / "output"

MODEL_NAME = "YOLO11n"
TRACKER_NAME = "ByteTrack"

CONFIDENCE = 0.10

VEHICLE_CLASSES = {
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
}

VEHICLE_NAMES = list(VEHICLE_CLASSES.values())


# ============================================================
# HELPER FUNCTIONS
# ============================================================

def notify_progress(callback, progress_data):
    """
    Send progress information to the backend.
    The callback is optional so this script can also run standalone.
    """
    if callback is None:
        return

    try:
        callback(progress_data)
    except Exception as error:
        print(f"Progress callback warning: {error}")


def create_timeline_entry(second):
    return {
        "second": second,
        "time": f"{second // 60:02d}:{second % 60:02d}",
        "vehicles": 0,
        "car": 0,
        "motorcycle": 0,
        "bus": 0,
        "truck": 0,
    }


# ============================================================
# MAIN PROCESSING FUNCTION
# ============================================================

def process_video(
    input_video,
    output_video,
    summary_file,
    csv_file,
    progress_callback=None,
):
    """
    Process a video using YOLO11 and ByteTrack.

    Parameters:
        input_video:
            Path to the uploaded/original video.

        output_video:
            Destination path for the annotated video.

        summary_file:
            Destination path for the JSON summary.

        csv_file:
            Destination path for the CSV report.

        progress_callback:
            Optional function receiving progress dictionaries.

    Returns:
        Dictionary containing the generated traffic summary.
    """

    input_video = Path(input_video)
    output_video = Path(output_video)
    summary_file = Path(summary_file)
    csv_file = Path(csv_file)

    # --------------------------------------------------------
    # Validate input
    # --------------------------------------------------------

    if not input_video.exists():
        raise FileNotFoundError(
            f"Input video not found: {input_video}"
        )

    output_video.parent.mkdir(parents=True, exist_ok=True)
    summary_file.parent.mkdir(parents=True, exist_ok=True)
    csv_file.parent.mkdir(parents=True, exist_ok=True)

    print("\n" + "=" * 55)
    print("TRAFFICVISION - SMART TRAFFIC DETECTION")
    print("=" * 55)

    print("\nLoading YOLO model...")

    model = YOLO(str(MODEL_PATH))

    print(f"Model loaded: {MODEL_NAME}")

    # --------------------------------------------------------
    # Open video
    # --------------------------------------------------------

    cap = cv2.VideoCapture(str(input_video))

    if not cap.isOpened():
        raise RuntimeError(
            f"Could not open video: {input_video}"
        )

    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    fps = cap.get(cv2.CAP_PROP_FPS)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

    if fps <= 0:
        fps = 30.0

    if total_frames <= 0:
        cap.release()
        raise RuntimeError(
            "Invalid video: unable to determine total frames."
        )

    print(f"Input: {input_video.name}")
    print(f"Resolution: {width}x{height}")
    print(f"FPS: {fps:.2f}")
    print(f"Total frames: {total_frames}")

    # --------------------------------------------------------
    # Create output video writer
    # --------------------------------------------------------

    fourcc = cv2.VideoWriter_fourcc(*"mp4v")

    writer = cv2.VideoWriter(
        str(output_video),
        fourcc,
        fps,
        (width, height),
    )

    if not writer.isOpened():
        cap.release()
        raise RuntimeError(
            "Could not create output video writer."
        )

    # --------------------------------------------------------
    # Tracking data
    # --------------------------------------------------------

    unique_vehicles = {}

    vehicle_counts = {
        "car": 0,
        "motorcycle": 0,
        "bus": 0,
        "truck": 0,
    }

    timeline = {}
    recent_activities = []

    processed_frames = 0
    currently_visible = 0

    start_time = time.time()

    print("\nStarting YOLO11 + ByteTrack...")
    print("Processing video...\n")

    notify_progress(
        progress_callback,
        {
            "status": "processing",
            "progress": 0,
            "processed_frames": 0,
            "total_frames": total_frames,
            "message": "Starting video analysis...",
        },
    )

    # --------------------------------------------------------
    # Frame-by-frame processing
    # --------------------------------------------------------

    try:
        while True:

            success, frame = cap.read()

            if not success:
                break

            processed_frames += 1

            # Run YOLO + ByteTrack
            results = model.track(
                frame,
                persist=True,
                classes=list(VEHICLE_CLASSES.keys()),
                tracker="bytetrack.yaml",
                conf=CONFIDENCE,
                verbose=False,
            )

            result = results[0]

            frame_visible_ids = set()

            # ------------------------------------------------
            # Read detected vehicles
            # ------------------------------------------------

            if (
                result.boxes is not None
                and result.boxes.id is not None
            ):

                boxes = result.boxes
                tracking_ids = boxes.id.int().cpu().tolist()
                class_ids = boxes.cls.int().cpu().tolist()

                for track_id, class_id in zip(
                    tracking_ids,
                    class_ids,
                ):

                    if class_id not in VEHICLE_CLASSES:
                        continue

                    vehicle_type = VEHICLE_CLASSES[class_id]

                    frame_visible_ids.add(track_id)

                    # Only count each tracking ID once
                    if track_id not in unique_vehicles:

                        first_seen_second = int(
                            (processed_frames - 1) / fps
                        )

                        unique_vehicles[track_id] = {
                            "track_id": track_id,
                            "vehicle_type": vehicle_type,
                            "first_seen_second": first_seen_second,
                            "first_seen_frame": processed_frames,
                        }

                        vehicle_counts[vehicle_type] += 1

                        # Add new vehicle to timeline
                        if first_seen_second not in timeline:
                            timeline[first_seen_second] = (
                                create_timeline_entry(
                                    first_seen_second
                                )
                            )

                        timeline[first_seen_second]["vehicles"] += 1

                        timeline[first_seen_second][vehicle_type] += 1

                        # Record recent activity
                        recent_activities.append({
                            "track_id": track_id,
                            "vehicle_type": vehicle_type,
                            "time": (
                                f"{first_seen_second // 60:02d}:"
                                f"{first_seen_second % 60:02d}"
                            ),
                            "frame": processed_frames,
                        })

            currently_visible = len(frame_visible_ids)

            # ------------------------------------------------
            # Annotate frame
            # ------------------------------------------------

            annotated_frame = result.plot()

            writer.write(annotated_frame)

            # ------------------------------------------------
            # Update progress
            # ------------------------------------------------

            progress = min(
                100,
                round(
                    processed_frames / total_frames * 100,
                    2,
                ),
            )

            if (
                processed_frames % 10 == 0
                or processed_frames == total_frames
            ):

                notify_progress(
                    progress_callback,
                    {
                        "status": "processing",
                        "progress": progress,
                        "processed_frames": processed_frames,
                        "total_frames": total_frames,
                        "vehicles_detected": len(unique_vehicles),
                        "message": (
                            f"Processing frame "
                            f"{processed_frames}/{total_frames}"
                        ),
                    },
                )

            if processed_frames % 100 == 0:
                print(
                    f"Processed {processed_frames}/{total_frames} "
                    f"frames ({progress}%)"
                )

    finally:
        cap.release()
        writer.release()

    # --------------------------------------------------------
    # Processing statistics
    # --------------------------------------------------------

    end_time = time.time()

    processing_time = end_time - start_time

    processing_fps = (
        processed_frames / processing_time
        if processing_time > 0
        else 0
    )

    # Keep the most recent 10 activities
    recent_activities = recent_activities[-10:]

    # Sort timeline chronologically
    sorted_timeline = [
        timeline[second]
        for second in sorted(timeline.keys())
    ]

    # --------------------------------------------------------
    # Build JSON summary
    # --------------------------------------------------------

    summary = {
        "project": "TrafficVision",
        "model": MODEL_NAME,
        "tracker": TRACKER_NAME,

        "generated_at": datetime.now().isoformat(),

        "video": {
            "filename": input_video.name,
            "width": width,
            "height": height,
            "fps": round(fps, 2),
        },

        "processing": {
            "total_frames": total_frames,
            "processed_frames": processed_frames,
            "processing_time_seconds": round(
                processing_time, 2
            ),
            "processing_fps": round(
                processing_fps, 2
            ),
        },

        "total_unique_vehicles": len(unique_vehicles),

        "vehicle_counts": vehicle_counts,

        "currently_visible": currently_visible,

        "timeline": sorted_timeline,

        "recent_activities": recent_activities,
    }

    # --------------------------------------------------------
    # Save JSON summary
    # --------------------------------------------------------

    with open(
        summary_file,
        "w",
        encoding="utf-8",
    ) as file:

        json.dump(
            summary,
            file,
            indent=4,
            ensure_ascii=False,
        )

    # --------------------------------------------------------
    # Save CSV report
    # --------------------------------------------------------

    with open(
        csv_file,
        "w",
        newline="",
        encoding="utf-8",
    ) as file:

        fieldnames = [
            "track_id",
            "vehicle_type",
            "first_seen_second",
            "first_seen_frame",
        ]

        csv_writer = csv.DictWriter(
            file,
            fieldnames=fieldnames,
        )

        csv_writer.writeheader()

        for vehicle in unique_vehicles.values():
            csv_writer.writerow(vehicle)

    # --------------------------------------------------------
    # Completion
    # --------------------------------------------------------

    print("\n" + "=" * 55)
    print("ANALYSIS COMPLETED")
    print("=" * 55)

    print(f"Processed frames: {processed_frames}/{total_frames}")
    print(f"Unique vehicles: {len(unique_vehicles)}")

    for vehicle_type, count in vehicle_counts.items():
        print(f"{vehicle_type.capitalize()}: {count}")

    print(f"Processing time: {processing_time:.2f} seconds")
    print(f"Processing FPS: {processing_fps:.2f}")

    print("\nGenerated files:")
    print(f"Annotated video: {output_video}")
    print(f"JSON summary: {summary_file}")
    print(f"CSV report: {csv_file}")

    notify_progress(
        progress_callback,
        {
            "status": "completed",
            "progress": 100,
            "processed_frames": processed_frames,
            "total_frames": total_frames,
            "vehicles_detected": len(unique_vehicles),
            "message": "Analysis completed successfully.",
        },
    )

    return summary


# ============================================================
# STANDALONE EXECUTION
# ============================================================

if __name__ == "__main__":

    OUTPUT_DIR = DEFAULT_OUTPUT

    process_video(
        input_video=DEFAULT_INPUT,
        output_video=OUTPUT_DIR / "tracked_traffic.mp4",
        summary_file=OUTPUT_DIR / "traffic_summary.json",
        csv_file=OUTPUT_DIR / "traffic_report.csv",
    )
