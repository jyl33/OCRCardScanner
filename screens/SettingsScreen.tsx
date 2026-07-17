import * as Google from "expo-auth-session/providers/google";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";

import { GOOGLE_IOS_CLIENT_ID, clearGoogleTokens, isGoogleConnected, saveGoogleTokens } from "../adapters/googleAuth";
import { getSheetConfig, setSheetConfig } from "../adapters/sheets";

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

export function SettingsScreen() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [spreadsheetId, setSpreadsheetId] = useState("");

  // access_type/prompt=consent force a refresh_token on every connect, not
  // just the first — without it a reconnect after disconnecting wouldn't
  // reliably return one, breaking the "stay signed in" flow.
  const [request, response, promptAsync] = Google.useAuthRequest({
    iosClientId: GOOGLE_IOS_CLIENT_ID,
    scopes: SCOPES,
    extraParams: { access_type: "offline", prompt: "consent" },
  });

  useEffect(() => {
    isGoogleConnected().then(setConnected);
    getSheetConfig().then((config) => {
      if (config.spreadsheetId) setSpreadsheetId(config.spreadsheetId);
    });
  }, []);

  useEffect(() => {
    if (response?.type === "success" && response.authentication) {
      saveGoogleTokens(response.authentication).then(() => setConnected(true));
    }
  }, [response]);

  async function handleDisconnect() {
    await clearGoogleTokens();
    setConnected(false);
  }

  async function handleSaveSheetConfig() {
    if (!spreadsheetId.trim()) {
      Alert.alert("Missing spreadsheet", "Paste a Google Sheet URL or ID first.");
      return;
    }
    await setSheetConfig(extractSpreadsheetId(spreadsheetId));
    Alert.alert("Saved", "Target spreadsheet saved.");
  }

  if (connected === null) {
    return <ActivityIndicator style={styles.loading} />;
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Google Sheets</Text>

      {!connected ? (
        <TouchableOpacity style={styles.button} disabled={!request} onPress={() => promptAsync()}>
          <Text style={styles.buttonText}>Connect Google Sheets</Text>
        </TouchableOpacity>
      ) : (
        <>
          <Text style={styles.connectedText}>Connected</Text>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Sheet URL or ID</Text>
            <TextInput
              style={styles.input}
              placeholder="Sheet URL or ID"
              value={spreadsheetId}
              onChangeText={setSpreadsheetId}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
          <Text style={styles.hint}>You'll name the tab (e.g. "Blez 7/14") each time you export from the Queue. If the tab name already exists, it will append rows to the sheet</Text>
          <TouchableOpacity style={styles.button} onPress={handleSaveSheetConfig}>
            <Text style={styles.buttonText}>Save Spreadsheet</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleDisconnect}>
            <Text style={styles.disconnectText}>Disconnect</Text>
          </TouchableOpacity>
        </>
      )}
    </ScrollView>
  );
}

function extractSpreadsheetId(input: string): string {
  // Accept either a raw ID or a full Sheets URL like
  // https://docs.google.com/spreadsheets/d/<ID>/edit
  const match = input.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : input.trim();
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16 },
  loading: { marginTop: 40 },
  heading: { fontSize: 18, fontWeight: "700", marginBottom: 16 },
  connectedText: { color: "#1a7f37", fontWeight: "600", marginBottom: 12 },
  field: { marginBottom: 12 },
  hint: { color: "#888", fontSize: 12, marginBottom: 12 },
  fieldLabel: { fontSize: 12, color: "#666", marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#ccc", borderRadius: 6, padding: 10, fontSize: 14 },
  button: { backgroundColor: "#1a1a1a", paddingVertical: 12, borderRadius: 8, alignItems: "center", marginBottom: 12 },
  buttonText: { color: "#fff", fontWeight: "600" },
  disconnectText: { color: "#c00", textAlign: "center", marginTop: 4 },
});
