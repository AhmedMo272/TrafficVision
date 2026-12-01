
import cv2
import torch
import torchvision
from ultralytics import YOLO

print("=" * 50)
print("SMART TRAFFIC DETECTION SYSTEM - YOLO TEST")
print("=" * 50)

# Check library compatibility
print("\n[1] Checking libraries...")

print("OpenCV:", cv2.__version__)
print("PyTorch:", torch.__version__)
print("Torchvision:", torchvision.__version__)

# Load pretrained YOLO model
print("\n[2] Loading YOLO11 Nano model...")

model = YOLO("yolo11n.pt")

print("\n[3] Model loaded successfully!")

# Display available object classes
print("\n[4] Available object classes:")

for class_id, class_name in model.names.items():
    print(f"{class_id}: {class_name}")

print("\nYOLO TEST COMPLETED SUCCESSFULLY!")
