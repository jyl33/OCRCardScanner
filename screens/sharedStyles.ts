import { StyleSheet } from "react-native";

/** Common look shared across capture/queue/review screens, kept in one place now that there are several of them. */
export const sharedStyles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  centered: { alignItems: "center", justifyContent: "center" },
  content: { paddingBottom: 40 },
  heading: { fontSize: 20, fontWeight: "700", marginBottom: 16 },
  // Explicit height, not just paddingVertical — Fix with AI swaps its
  // content between a Text label and an ActivityIndicator while loading,
  // and the two don't share the same natural content height, so an
  // auto-sized (padding-only) box grows/shrinks between the two states.
  // Explicit height + justifyContent: 'center' makes both render at the
  // same fixed size regardless of which content is inside.
  button: {
    height: 50,
    backgroundColor: "#1a1a1a",
    paddingHorizontal: 24,
    borderRadius: 8,
    marginTop: 12,
    minWidth: 220,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonSecondary: { backgroundColor: "#555" },
  buttonText: { color: "#fff", fontWeight: "600" },
  // Fix with AI stays purple in both states — never switches to a warning
  // color, since it's an AI action, not a warning. Only fill/border
  // prominence changes: solid while there's something outstanding for it to
  // fix, outlined/quiet once the form is already 100% complete. Both
  // variants share the same borderWidth (invisible on the solid one, its
  // color matching the fill) so toggling between them can't shift the
  // button's height — same fix as the pixel-shift bug in the Queue screens.
  fixWithAiSolid: { backgroundColor: "#5b3bbf", borderWidth: 1, borderColor: "#5b3bbf" },
  fixWithAiOutline: { backgroundColor: "transparent", borderWidth: 1, borderColor: "#5b3bbf" },
  fixWithAiOutlineText: { color: "#5b3bbf", fontWeight: "600" },
  cancelText: { color: "#888", marginTop: 16, textAlign: "center" },
  linkText: { color: "#3366cc", marginTop: 16, textAlign: "center" },
  error: { color: "#c00", marginBottom: 16, textAlign: "center" },
  preview: { width: "100%", height: 260, backgroundColor: "#eee", borderRadius: 8, marginBottom: 12 },
  completeness: { fontWeight: "700", marginBottom: 16 },
  cacheHit: { fontWeight: "700", marginBottom: 16, color: "#1a5f9e" },
  // Same purple used app-wide for AI-related state (Queue's AI-assisted
  // badge, the per-field AI border below) — kept as its own style so it can
  // share the same fixed-height slot as completeness/cacheHit above.
  reviewedByAiBadge: { fontWeight: "700", marginBottom: 16, color: "#5b3bbf" },
  rawTextToggle: { color: "#3366cc", marginTop: 8, marginBottom: 8 },
  field: { marginBottom: 12 },
  fieldLabel: { fontSize: 12, color: "#666", marginBottom: 4 },
  fieldLabelFlagged: { color: "#c00" },
  fieldLabelAiFilled: { color: "#5b3bbf" },
  input: { borderWidth: 1, borderColor: "#ccc", borderRadius: 6, padding: 10, fontSize: 16 },
  inputFlagged: { borderColor: "#c00" },
  inputAiFilled: { borderColor: "#5b3bbf" },
  mono: { fontFamily: "Menlo", fontSize: 12, marginBottom: 16 },
});
