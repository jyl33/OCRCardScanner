import { CameraView, useCameraPermissions } from "expo-camera";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useMemo, useRef, useState } from "react";
import { Animated, LayoutChangeEvent, LayoutRectangle, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { computeCropRect, Rect } from "./cropGeometry";

// Roughly matches a standard PSA slab's width:height ratio — a visual guide,
// not a precise physical measurement, so exactness isn't critical.
const GUIDE_ASPECT_RATIO = 0.65;
const SHUTTER_SIZE = 76;
const LIBRARY_ICON_WIDTH = 28;

interface CameraCaptureProps {
  retakingItemId: string | null;
  onCaptured: (uri: string) => void;
  onPickFromLibrary: () => void;
  onCancelRetake: () => void;
}

export function CameraCapture({ retakingItemId, onCaptured, onPickFromLibrary, onCancelRetake }: CameraCaptureProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const [capturing, setCapturing] = useState(false);
  const [layout, setLayout] = useState<LayoutRectangle | null>(null);
  const cameraRef = useRef<CameraView>(null);
  const insets = useSafeAreaInsets();
  const flashAnim = useRef(new Animated.Value(0)).current;

  function triggerFlash() {
    flashAnim.setValue(0.4);
    Animated.timing(flashAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start();
  }

  // Centered between the screen's left edge and the shutter button's left
  // edge, rather than a fixed offset — keeps it visually balanced across
  // device widths instead of drifting closer to (or further from) the
  // shutter as screen width changes.
  const libraryButtonLeft = layout ? (layout.width - SHUTTER_SIZE) / 4 - LIBRARY_ICON_WIDTH / 2 : 24;

  const guideRect = useMemo<Rect | null>(() => {
    if (!layout) return null;
    const width = layout.width * 0.75;
    const height = Math.min(width / GUIDE_ASPECT_RATIO, layout.height * 0.65);
    const finalWidth = height * GUIDE_ASPECT_RATIO;
    return {
      x: (layout.width - finalWidth) / 2,
      y: (layout.height - height) / 2,
      width: finalWidth,
      height,
    };
  }, [layout]);

  function handleLayout(event: LayoutChangeEvent) {
    setLayout(event.nativeEvent.layout);
  }

  async function handleShutter() {
    if (!cameraRef.current || capturing) return;
    setCapturing(true);
    triggerFlash();
    try {
      // Same reasoning as the old ImagePicker flow: max quality, OCR fidelity
      // matters more than file size for a photo that's never persisted long-term.
      const photo = await cameraRef.current.takePictureAsync({ quality: 1 });

      if (layout && guideRect) {
        const cropRect = computeCropRect(layout, { width: photo.width, height: photo.height }, guideRect);
        const cropped = await ImageManipulator.manipulate(photo.uri)
          .crop({ originX: cropRect.x, originY: cropRect.y, width: cropRect.width, height: cropRect.height })
          .renderAsync();
        const saved = await cropped.saveAsync({ compress: 1, format: SaveFormat.JPEG });
        onCaptured(saved.uri);
      } else {
        onCaptured(photo.uri);
      }
    } finally {
      setCapturing(false);
    }
  }

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={[styles.container, styles.permissionContainer]}>
        <Text style={styles.permissionText}>Camera access is needed to scan slabs.</Text>
        <TouchableOpacity style={styles.button} onPress={requestPermission}>
          <Text style={styles.buttonText}>Grant Camera Access</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onPickFromLibrary}>
          <Text style={styles.linkText}>Choose from Library Instead</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container} onLayout={handleLayout}>
      <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" />

      {guideRect && (
        <>
          <View pointerEvents="none" style={[styles.mask, { top: 0, left: 0, right: 0, height: guideRect.y }]} />
          <View
            pointerEvents="none"
            style={[styles.mask, { top: guideRect.y + guideRect.height, left: 0, right: 0, bottom: 0 }]}
          />
          <View
            pointerEvents="none"
            style={[styles.mask, { top: guideRect.y, left: 0, width: guideRect.x, height: guideRect.height }]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.mask,
              { top: guideRect.y, left: guideRect.x + guideRect.width, right: 0, height: guideRect.height },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.guideBorder,
              { top: guideRect.y, left: guideRect.x, width: guideRect.width, height: guideRect.height },
            ]}
          />
          <Text pointerEvents="none" style={[styles.guideLabel, { top: guideRect.y - 28 }]}>
            Align slab within frame
          </Text>
        </>
      )}

      {retakingItemId && (
        <View style={[styles.retakeBanner, { top: insets.top + 12 }]}>
          <Text style={styles.retakeBannerText}>Retaking photo — tap the shutter</Text>
          <TouchableOpacity onPress={onCancelRetake}>
            <Text style={styles.retakeBannerCancel}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={[styles.bottomBar, { bottom: insets.bottom + 24 }]}>
        <TouchableOpacity style={[styles.libraryButton, { left: libraryButtonLeft }]} onPress={onPickFromLibrary} hitSlop={8}>
          <Text style={styles.libraryIcon}>🖼️</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.shutter} onPress={handleShutter} disabled={capturing}>
          <View style={styles.shutterInner} />
        </TouchableOpacity>
      </View>

      <Animated.View pointerEvents="none" style={[styles.flash, { opacity: flashAnim }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  permissionContainer: { alignItems: "center", justifyContent: "center", padding: 24 },
  permissionText: { color: "#fff", textAlign: "center", marginBottom: 16, fontSize: 16 },
  button: { backgroundColor: "#1a1a1a", paddingVertical: 14, paddingHorizontal: 24, borderRadius: 8, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "600" },
  linkText: { color: "#8ab4f8", marginTop: 16, textAlign: "center" },
  mask: { position: "absolute", backgroundColor: "rgba(0,0,0,0.55)" },
  // Square corners deliberately — the mask around this is built from four
  // separate rectangular strips (not a single shape with a cutout), so a
  // rounded border here would show the mask's sharp corners poking past the
  // curve. Matches a PSA slab's corners reasonably well anyway.
  guideBorder: { position: "absolute", borderWidth: 2, borderColor: "#fff" },
  guideLabel: { position: "absolute", left: 0, right: 0, color: "#fff", textAlign: "center", fontSize: 13, fontWeight: "600" },
  retakeBanner: {
    position: "absolute",
    left: 20,
    right: 20,
    backgroundColor: "rgba(0,0,0,0.7)",
    borderRadius: 8,
    padding: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  retakeBannerText: { color: "#fff", fontSize: 13, flexShrink: 1 },
  retakeBannerCancel: { color: "#8ab4f8", fontSize: 13, marginLeft: 8 },
  bottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
  },
  libraryButton: { position: "absolute", top: 26 },
  libraryIcon: { fontSize: 26 },
  shutter: {
    width: SHUTTER_SIZE,
    height: SHUTTER_SIZE,
    borderRadius: SHUTTER_SIZE / 2,
    borderWidth: 4,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: "#fff" },
  flash: { ...StyleSheet.absoluteFillObject, backgroundColor: "#fff" },
});
