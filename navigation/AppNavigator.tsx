import { NavigationContainer, NavigatorScreenParams, useNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, StyleSheet, Text, TouchableOpacity } from "react-native";

import { aiFieldKeys, fixCardWithAi, mergeAiFields } from "../adapters/aiFix";
import { CardRecord, generateCardId } from "../engine";
import { runQueueItem } from "../queue/runQueueItem";
import { QueueItem, sqliteCaptureQueue } from "../storage/captureQueue";
import { sqliteCertCache } from "../storage/certCache";
import { CameraCapture } from "../screens/CameraCapture";
import { CaptureQueueList } from "../screens/CaptureQueueList";
import { ReviewForm } from "../screens/ReviewForm";
import { ScanHistory } from "../screens/ScanHistory";
import { SettingsScreen } from "../screens/SettingsScreen";

type TabParamList = {
  Scan: undefined;
  Queue: undefined;
  History: undefined;
};

type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  Review: undefined;
  EditHistoryCard: undefined;
  Settings: undefined;
};

const Tab = createBottomTabNavigator<TabParamList>();
const RootStack = createNativeStackNavigator<RootStackParamList>();

function SettingsButton({ onPress }: { onPress: () => void }) {
  return (
    <TouchableOpacity onPress={onPress} hitSlop={8} style={styles.settingsButton}>
      <Text style={styles.settingsGear}>⚙</Text>
    </TouchableOpacity>
  );
}

// Plain emoji glyphs, matching the rest of the app's icon-library-free
// convention (gear, checkmarks, chevrons elsewhere) — no vector-icon
// dependency needed for three static tab icons.
function TabIcon({ glyph, size }: { glyph: string; size: number }) {
  return <Text style={{ fontSize: size }}>{glyph}</Text>;
}

export function AppNavigator() {
  const navigationRef = useNavigationContainerRef<RootStackParamList>();

  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [retakingItemId, setRetakingItemId] = useState<string | null>(null);
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);
  const [editingHistoryRecord, setEditingHistoryRecord] = useState<CardRecord | null>(null);

  const refreshQueue = useCallback(() => {
    sqliteCaptureQueue.getAll().then(setQueueItems);
  }, []);

  // Durable queue means whatever was mid-batch on last close is still here.
  useEffect(() => {
    refreshQueue();
  }, [refreshQueue]);

  // The set of items a "Review" pushed screen can page through with
  // Prev/Next — anything with a record to look at, same set CaptureQueueList
  // already treats as tappable via onReview. Order matches getAll() (oldest
  // capture first), so an index into this array stays meaningful across a
  // confirm-triggered refresh as long as the confirmed item doesn't leave
  // the set (it doesn't — it moves ready -> confirmed, still included, until
  // a later export removes it entirely).
  const reviewableItems = useMemo(
    () => queueItems.filter((item) => (item.status === "ready" || item.status === "confirmed") && item.record),
    [queueItems]
  );
  const reviewItem = reviewIndex !== null ? reviewableItems[reviewIndex] : undefined;
  const hasPreviousReview = reviewIndex !== null && reviewIndex > 0;
  const hasNextReview = reviewIndex !== null && reviewIndex < reviewableItems.length - 1;

  function openSettings() {
    navigationRef.navigate("Settings");
  }

  async function handleCaptured(uri: string) {
    if (retakingItemId) {
      const id = retakingItemId;
      setRetakingItemId(null);
      await sqliteCaptureQueue.retake(id, uri);
      refreshQueue();
      runQueueItem(id, uri, refreshQueue);
      return;
    }

    const id = generateCardId();
    await sqliteCaptureQueue.enqueue(id, uri);
    refreshQueue();
    // Fire-and-forget: camera view stays open for the next shot while this
    // processes in the background.
    runQueueItem(id, uri, refreshQueue);
  }

  async function handlePickFromLibrary() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", "Allow photo library access to scan slabs.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      quality: 1,
      allowsMultipleSelection: true,
      selectionLimit: 0,
    });
    if (result.canceled || result.assets.length === 0) return;

    for (const asset of result.assets) {
      // Photos library assets can be encoded as HEIC/WebP/etc — normalize to
      // real JPEG bytes here, same as the camera-capture path, so every
      // downstream consumer (debug log upload, AI fallback's media_type)
      // can trust the file is actually what it claims to be.
      const normalized = await ImageManipulator.manipulate(asset.uri).renderAsync();
      const saved = await normalized.saveAsync({ compress: 1, format: SaveFormat.JPEG });

      const id = generateCardId();
      await sqliteCaptureQueue.enqueue(id, saved.uri);
      runQueueItem(id, saved.uri, refreshQueue);
    }
    refreshQueue();
    navigationRef.navigate("Tabs", { screen: "Queue" });
  }

  function handleRetake(item: QueueItem) {
    setReviewIndex(null);
    setRetakingItemId(item.id);
    navigationRef.navigate("Tabs", { screen: "Scan" });
  }

  async function handleDiscard(item: QueueItem) {
    await sqliteCaptureQueue.remove(item.id);
    refreshQueue();
  }

  // Stays in the queue as "confirmed" — not written to history yet. A batch
  // export (CSV or Sheets) from the queue screen is what actually commits
  // it, so the Cards screen only ever shows exported history.
  async function confirmItem(record: CardRecord, item: QueueItem) {
    await sqliteCaptureQueue.markConfirmed(item.id, record);
    refreshQueue();
  }

  // Persists an in-progress edit (Fix with AI) without confirming — status
  // stays whatever it was, only record_json (and which fields are currently
  // AI-provided) moves, so leaving Review without hitting Confirm doesn't
  // lose the AI-suggested fields or the "AI-assisted" indicator.
  async function handleFieldsChangedFromReview(record: CardRecord, aiFixedFields: string[], item: QueueItem) {
    await sqliteCaptureQueue.updateRecord(item.id, record, aiFixedFields);
    refreshQueue();
  }

  function handleReview(item: QueueItem) {
    const index = reviewableItems.findIndex((i) => i.id === item.id);
    setReviewIndex(index >= 0 ? index : null);
    navigationRef.navigate("Review");
  }

  function closeReview() {
    setReviewIndex(null);
    navigationRef.goBack();
  }

  async function handleConfirmedFromReview(record: CardRecord, item: QueueItem) {
    await confirmItem(record, item);
    if (hasNextReview && reviewIndex !== null) {
      setReviewIndex(reviewIndex + 1);
    } else {
      closeReview();
    }
  }

  // Inline confirm from the queue row — no edits, just approves the record
  // as read. Only offered in the UI for items with no missing fields.
  async function handleQuickConfirm(item: QueueItem) {
    if (!item.record) return;
    await confirmItem(item.record, item);
  }

  async function handleConfirmAllReady(items: QueueItem[]) {
    for (const item of items) {
      if (item.record) {
        await sqliteCaptureQueue.markConfirmed(item.id, item.record);
      }
    }
    refreshQueue();
  }

  // Toggle's the other direction — back to "ready", still in the queue
  // (never deleted), so a mis-tap or a change of mind doesn't lose anything.
  async function handleUnconfirm(item: QueueItem) {
    await sqliteCaptureQueue.unconfirm(item.id);
    refreshQueue();
  }

  async function handleUnconfirmAll(items: QueueItem[]) {
    for (const item of items) {
      await sqliteCaptureQueue.unconfirm(item.id);
    }
    refreshQueue();
  }

  // Batch version of Review's "Fix with AI" button — still a deliberate
  // human tap (this whole function only runs because someone pressed a
  // button), just applied to every not-fully-confident ready item at once
  // instead of one at a time. Sequential, not parallel, so a slow/failing
  // card doesn't race the others; a per-item failure (network error, or the
  // model correctly refusing a bad photo) is skipped, not fatal to the rest.
  // Still only ever writes into record_json via updateRecord — the human
  // still has to open Review and hit Confirm before anything's final.
  async function handleFixAllWithAi(items: QueueItem[]) {
    let fixed = 0;
    let failed = 0;
    for (const item of items) {
      if (!item.record) continue;
      try {
        const aiFields = await fixCardWithAi(item.imageUri);
        await sqliteCaptureQueue.updateRecord(item.id, mergeAiFields(item.record, aiFields), aiFieldKeys(aiFields));
        fixed++;
      } catch {
        failed++;
      }
    }
    refreshQueue();
    Alert.alert(
      "Fix with AI",
      `Improved ${fixed} card${fixed === 1 ? "" : "s"}.${failed > 0 ? ` ${failed} couldn't be improved.` : ""}`
    );
  }

  // Editing an already-exported card from History — a real pushed stack
  // screen (not a local render-swap) so it gets the same swipe-back gesture
  // as Review. No Prev/Next here: History edits are one-off corrections, not
  // batch review (see plan doc scoping decision).
  function openHistoryEdit(record: CardRecord) {
    setEditingHistoryRecord(record);
    navigationRef.navigate("EditHistoryCard");
  }

  function closeHistoryEdit() {
    setEditingHistoryRecord(null);
    navigationRef.goBack();
  }

  async function handleSaveHistoryEdit(record: CardRecord) {
    await sqliteCertCache.putCert(record);
    closeHistoryEdit();
  }

  async function handleExportComplete(items: QueueItem[]) {
    for (const item of items) {
      if (item.record) {
        await sqliteCertCache.putCert(item.record);
      }
    }
    await sqliteCaptureQueue.removeMany(items.map((item) => item.id));
    refreshQueue();
  }

  return (
    <NavigationContainer ref={navigationRef}>
      <RootStack.Navigator>
        <RootStack.Screen name="Tabs" options={{ headerShown: false }}>
          {() => (
            <Tab.Navigator>
              <Tab.Screen
                name="Scan"
                options={{ headerShown: false, tabBarIcon: ({ size }) => <TabIcon glyph="📷" size={size} /> }}
              >
                {() => (
                  <CameraCapture
                    retakingItemId={retakingItemId}
                    onCaptured={handleCaptured}
                    onPickFromLibrary={handlePickFromLibrary}
                    onCancelRetake={() => setRetakingItemId(null)}
                  />
                )}
              </Tab.Screen>
              <Tab.Screen
                name="Queue"
                options={{
                  title: "Queue",
                  tabBarBadge: queueItems.length > 0 ? queueItems.length : undefined,
                  tabBarIcon: ({ size }) => <TabIcon glyph="📥" size={size} />,
                  headerRight: () => <SettingsButton onPress={openSettings} />,
                }}
              >
                {() => (
                  <CaptureQueueList
                    items={queueItems}
                    onReview={handleReview}
                    onRetake={handleRetake}
                    onDiscard={handleDiscard}
                    onExportComplete={handleExportComplete}
                    onQuickConfirm={handleQuickConfirm}
                    onConfirmAllReady={handleConfirmAllReady}
                    onUnconfirm={handleUnconfirm}
                    onUnconfirmAll={handleUnconfirmAll}
                    onFixAllWithAi={handleFixAllWithAi}
                  />
                )}
              </Tab.Screen>
              <Tab.Screen
                name="History"
                options={{
                  title: "History",
                  tabBarIcon: ({ size }) => <TabIcon glyph="🕘" size={size} />,
                  headerRight: () => <SettingsButton onPress={openSettings} />,
                }}
              >
                {() => <ScanHistory onEdit={openHistoryEdit} />}
              </Tab.Screen>
            </Tab.Navigator>
          )}
        </RootStack.Screen>

        <RootStack.Screen
          name="Review"
          options={{
            title: reviewItem?.record ? `${reviewItem.record.year} ${reviewItem.record.subject}`.trim() || "Review" : "Review",
          }}
        >
          {() =>
            reviewItem?.record ? (
              <ReviewForm
                key={reviewItem.id}
                imageUri={reviewItem.imageUri}
                record={reviewItem.record}
                aiFixedFields={reviewItem.aiFixedFields}
                onRetake={() => handleRetake(reviewItem)}
                onConfirm={(record) => handleConfirmedFromReview(record, reviewItem)}
                onFieldsChanged={(record, aiFixedFields) => handleFieldsChangedFromReview(record, aiFixedFields, reviewItem)}
                onCancel={closeReview}
                hasPrevious={hasPreviousReview}
                hasNext={hasNextReview}
                onPrevious={() => reviewIndex !== null && setReviewIndex(reviewIndex - 1)}
                onNext={() => reviewIndex !== null && setReviewIndex(reviewIndex + 1)}
              />
            ) : null
          }
        </RootStack.Screen>

        <RootStack.Screen
          name="EditHistoryCard"
          options={{
            title: editingHistoryRecord ? `${editingHistoryRecord.year} ${editingHistoryRecord.subject}`.trim() || "Edit Card" : "Edit Card",
          }}
        >
          {() =>
            editingHistoryRecord ? (
              <ReviewForm
                record={editingHistoryRecord}
                onConfirm={handleSaveHistoryEdit}
                onCancel={closeHistoryEdit}
                confirmLabel="Save Changes"
              />
            ) : null
          }
        </RootStack.Screen>

        <RootStack.Screen name="Settings" options={{ title: "Settings" }}>
          {() => <SettingsScreen />}
        </RootStack.Screen>
      </RootStack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  settingsButton: { paddingRight: 12 },
  settingsGear: { fontSize: 20 },
});
