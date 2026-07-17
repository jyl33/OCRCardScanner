export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Size {
  width: number;
  height: number;
}

/**
 * Maps a guide rectangle drawn in on-screen view coordinates to a crop
 * rectangle in the captured photo's pixel coordinates.
 *
 * This is a plain uniform scale, not a general "cover" inverse-mapping,
 * because expo-camera's iOS implementation already crops the captured photo
 * to match the preview layer's aspect ratio before returning it (see
 * CameraPhotoCapture.swift — AVMakeRect(aspectRatio: previewSize, ...)).
 * So photoSize and viewSize always share the same aspect ratio, and a single
 * scale factor (photoWidth / viewWidth) is exact — no separate horizontal/
 * vertical crop-offset term is needed.
 */
export function computeCropRect(viewSize: Size, photoSize: Size, guideRectInView: Rect): Rect {
  const scale = photoSize.width / viewSize.width;

  const originX = Math.round(guideRectInView.x * scale);
  const originY = Math.round(guideRectInView.y * scale);
  const width = Math.round(guideRectInView.width * scale);
  const height = Math.round(guideRectInView.height * scale);

  // Defensive clamp in case of rounding at the edges — never request a crop
  // that falls outside the actual photo bounds.
  const clampedX = Math.max(0, Math.min(originX, photoSize.width - 1));
  const clampedY = Math.max(0, Math.min(originY, photoSize.height - 1));
  return {
    x: clampedX,
    y: clampedY,
    width: Math.max(1, Math.min(width, photoSize.width - clampedX)),
    height: Math.max(1, Math.min(height, photoSize.height - clampedY)),
  };
}
