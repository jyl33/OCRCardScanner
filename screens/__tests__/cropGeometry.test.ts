import { computeCropRect } from "../cropGeometry";

describe("computeCropRect", () => {
  it("scales a centered guide rect 1:1 when photo size matches view size", () => {
    const rect = computeCropRect({ width: 400, height: 800 }, { width: 400, height: 800 }, { x: 50, y: 100, width: 300, height: 460 });
    expect(rect).toEqual({ x: 50, y: 100, width: 300, height: 460 });
  });

  it("scales up when the photo is higher resolution than the view", () => {
    // Photo is 3x the view's pixel density (matches a typical @3x device).
    const rect = computeCropRect({ width: 400, height: 800 }, { width: 1200, height: 2400 }, { x: 50, y: 100, width: 300, height: 460 });
    expect(rect).toEqual({ x: 150, y: 300, width: 900, height: 1380 });
  });

  it("clamps a crop that would run past the photo's right/bottom edge", () => {
    const rect = computeCropRect({ width: 100, height: 100 }, { width: 100, height: 100 }, { x: 80, y: 80, width: 40, height: 40 });
    expect(rect.x).toBe(80);
    expect(rect.y).toBe(80);
    expect(rect.width).toBe(20);
    expect(rect.height).toBe(20);
  });

  it("clamps a guide rect origin that falls outside the photo entirely", () => {
    const rect = computeCropRect({ width: 100, height: 100 }, { width: 100, height: 100 }, { x: 150, y: 150, width: 50, height: 50 });
    expect(rect.x).toBe(99);
    expect(rect.y).toBe(99);
    expect(rect.width).toBe(1);
    expect(rect.height).toBe(1);
  });
});
