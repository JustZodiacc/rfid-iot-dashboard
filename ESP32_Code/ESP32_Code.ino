#include <Arduino.h>
#include <SPI.h>
#include <MFRC522.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include "secrets.h" // copy secrets.example.h to secrets.h and fill it in

/* ===== BOARD: ESP32-S3 =====
   These pins do NOT work on a classic ESP32 (GPIO 6-11 drive its flash chip)
   or on an ESP32-C3 (different SPI pins).

   Part            Pin on part   ESP32-S3
   Buzzer          +             GPIO 4
   Green LED       + (220 ohm)   GPIO 5
   Red LED         + (220 ohm)   GPIO 6
   Relay module    IN            GPIO 7   (HIGH = door unlocked)
   RC522 reader    RST           GPIO 8
   RC522 reader    SDA (SS)      GPIO 10
   RC522 reader    MOSI          GPIO 11
   RC522 reader    SCK           GPIO 12
   RC522 reader    MISO          GPIO 13
   RC522 reader    3.3V          3V3      (never 5V)
   RC522 reader    IRQ           not connected
   All grounds joined to GND. */
#define BUZZER_PIN   4
#define GREEN_LED    5
#define RED_LED      6
#define RELAY_PIN    7

#define RST_PIN   8
#define SS_PIN   10
#define MOSI_PIN 11
#define SCK_PIN  12
#define MISO_PIN 13

MFRC522 mfrc522(SS_PIN, RST_PIN);

/* WiFi login and authorized cards are in secrets.h, which git ignores. */

/* ===== BACKEND ===== */
const char* API_BASE = "http://192.168.100.4:5000"; // IP of the PC running the backend (run ipconfig)
const char* DEVICE_ID = "door_01";

/* ===== STATE ===== */
bool lockdown = false;
bool actionActive = false;
unsigned long actionStart = 0;

/* ===== COMMAND POLLING ===== */
unsigned long lastCmdCheck = 0;
const unsigned long CMD_INTERVAL = 1500; // 1.5s

/* ===== NETWORK LIMITS (keep the door responsive if the PC is off) ===== */
const int HTTP_TIMEOUT_MS = 1500;
const unsigned long WIFI_RETRY_MS = 15000;

/* ===== DOOR STATE ===== */
String doorStatus = "CLOSED";   // CLOSED | OPEN | LOCKDOWN
unsigned long doorTimer = 0;

/* ===== AUTHORIZED CARDS ===== */
String authorizedCards[] = { AUTHORIZED_CARDS };

/* ===== WIFI ===== */
void setupWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  Serial.print("Connecting WiFi");
  unsigned long t0 = millis();

  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 15000) {
    delay(300);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\nWiFi connected");
    Serial.print("ESP32 IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("\nWiFi failed");
  }
}

// Never waits: cards must keep working while WiFi is down.
bool ensureWifi() {
  static unsigned long lastRetry = 0;
  if (WiFi.status() == WL_CONNECTED) return true;

  if (millis() - lastRetry > WIFI_RETRY_MS) {
    lastRetry = millis();
    Serial.println("WiFi lost, reconnecting");
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  }
  return false;
}

/* ===== DOOR ===== */
void unlockDoor() {
  digitalWrite(GREEN_LED, HIGH);
  digitalWrite(RELAY_PIN, HIGH);
  doorStatus = "OPEN";
  doorTimer = millis();
  actionStart = millis();
  actionActive = true;
}

// Locks the door and goes back to LOCKDOWN if one is still on.
void lockDoor() {
  digitalWrite(GREEN_LED, LOW);
  digitalWrite(RED_LED, LOW);
  digitalWrite(RELAY_PIN, LOW);
  actionActive = false;
  doorStatus = lockdown ? "LOCKDOWN" : "CLOSED";
}

/* ===== BUZZER ===== */
void beepGranted() {
  digitalWrite(BUZZER_PIN, HIGH);
  delay(150);
  digitalWrite(BUZZER_PIN, LOW);
}

void beepDenied() {
  for (int i = 0; i < 2; i++) {
    digitalWrite(BUZZER_PIN, HIGH);
    delay(300);
    digitalWrite(BUZZER_PIN, LOW);
    delay(150);
  }
}

void buzzerTest() {
  for (int i = 0; i < 3; i++) {
    digitalWrite(BUZZER_PIN, HIGH);
    delay(200);
    digitalWrite(BUZZER_PIN, LOW);
    delay(200);
  }
}

/* ===== BACKEND: SEND ACCESS EVENT ===== */
void sendAccessEvent(const String& uid, const String& status) {
  if (!ensureWifi()) return;

  HTTPClient http;
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.begin(String(API_BASE) + "/api/access");
  http.addHeader("Content-Type", "application/json");

  StaticJsonDocument<200> doc;
  doc["deviceId"] = DEVICE_ID;
  doc["uid"] = uid;
  doc["status"] = status;

  String body;
  serializeJson(doc, body);

  int code = http.POST(body);
  Serial.print("Access POST -> ");
  Serial.println(code);

  http.end();
}

/* ===== HEARTBEAT (with debug) ===== */
void sendHeartbeat() {
  if (!ensureWifi()) return;

  HTTPClient http;
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.begin(String(API_BASE) + "/api/heartbeat");
  http.addHeader("Content-Type", "application/json");

  StaticJsonDocument<128> doc;
  doc["deviceId"] = DEVICE_ID;
  doc["doorStatus"] = doorStatus;

  String body;
  serializeJson(doc, body);

  int code = http.POST(body);
  Serial.print("Heartbeat POST -> ");
  Serial.print(code);
  Serial.print("  doorStatus=");
  Serial.println(doorStatus);

  http.end();
}

/* ===== BACKEND: POLL COMMAND ===== */
void checkCommand() {
  if (!ensureWifi()) return;

  HTTPClient http;
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
  String url = String(API_BASE) + "/api/control/pending?deviceId=" + DEVICE_ID;
  http.begin(url);

  int code = http.GET();
  if (code != 200) {
    http.end();
    return;
  }

  StaticJsonDocument<200> doc;
  deserializeJson(doc, http.getString());
  http.end();

  if (doc["cmd"].isNull()) return;

  String cmd = doc["cmd"];
  Serial.print("CMD received: ");
  Serial.println(cmd);

  if (cmd == "open") {
    // ===== OPEN DOOR FROM DASHBOARD =====
    // Green LED animation (unchanged)
    for (int i = 0; i < 4; i++) {
      digitalWrite(GREEN_LED, HIGH);
      delay(200);
      digitalWrite(GREEN_LED, LOW);
      delay(200);
    }

    beepGranted();

    // same auto-close as RFID; also works as an admin override in lockdown
    unlockDoor();
    sendHeartbeat();
  }
  else if (cmd == "buzzer_test") {
    buzzerTest();
  }
  else if (cmd == "lockdown_on") {
    lockdown = true;
    lockDoor(); // lock now, even if the door was open
    sendHeartbeat();
    Serial.println("LOCKDOWN ENABLED");
  }
  else if (cmd == "lockdown_off") {
    lockdown = false;
    if (doorStatus == "LOCKDOWN") doorStatus = "CLOSED";
    sendHeartbeat();
    Serial.println("LOCKDOWN DISABLED");
  }
}

/* ===== AUTH CHECK ===== */
bool isAuthorized(const String& uid) {
  for (int i = 0; i < (int)(sizeof(authorizedCards) / sizeof(authorizedCards[0])); i++) {
    if (uid.equals(authorizedCards[i])) return true;
  }
  return false;
}

/* ===== SETUP ===== */
void setup() {
  Serial.begin(115200);
  delay(1000);

  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(GREEN_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);
  pinMode(RELAY_PIN, OUTPUT);

  digitalWrite(BUZZER_PIN, LOW);
  digitalWrite(GREEN_LED, LOW);
  digitalWrite(RED_LED, LOW);
  digitalWrite(RELAY_PIN, LOW);

  setupWifi();

  SPI.begin(SCK_PIN, MISO_PIN, MOSI_PIN, SS_PIN);
  mfrc522.PCD_Init();
  Serial.println("RFID ready");
}

/* ===== LOOP ===== */
void loop() {

  // ✅ ONE heartbeat timer only (you had two)
  static unsigned long lastHeartbeat = 0;
  if (millis() - lastHeartbeat > 5000) {
    sendHeartbeat();
    lastHeartbeat = millis();
  }

  /* ---- POLL COMMANDS ---- */
  if (millis() - lastCmdCheck > CMD_INTERVAL) {
    lastCmdCheck = millis();
    checkCommand();
  }

  /* ---- RFID ---- */
  if (!lockdown &&
      mfrc522.PICC_IsNewCardPresent() &&
      mfrc522.PICC_ReadCardSerial()) {

    String uid = "";
    for (byte i = 0; i < mfrc522.uid.size; i++) {
      if (mfrc522.uid.uidByte[i] < 0x10) uid += "0";
      uid += String(mfrc522.uid.uidByte[i], HEX);
    }
    uid.toUpperCase();

    Serial.print("RFID UID: ");
    Serial.println(uid);

    bool ok = isAuthorized(uid);

    if (ok) {
      unlockDoor();
      beepGranted();
      sendAccessEvent(uid, "authorized"); // backend marks the door OPEN from this
    } else {
      digitalWrite(RED_LED, HIGH);
      beepDenied();
      sendAccessEvent(uid, "unauthorized");
      // Start the red LED timer, but don't extend a door that is already open
      if (!actionActive) actionStart = millis();
      actionActive = true;
    }

    mfrc522.PICC_HaltA();
    mfrc522.PCD_StopCrypto1();
  }

  /* ---- RESET OUTPUTS (this is your “door closes when LED goes off”) ---- */
  if (actionActive && millis() - actionStart > 3000) {
    bool wasOpen = doorStatus == "OPEN";
    lockDoor();

    if (wasOpen) {
      Serial.println("DOOR CLOSED (by reset)");
      sendHeartbeat();
    }
  }

  /* ---- SAFETY AUTO-CLOSE (backup, if reset didn’t run) ---- */
  if (doorStatus == "OPEN" && millis() - doorTimer > 5000) {
    lockDoor();
    Serial.println("DOOR CLOSED (by timer)");
    sendHeartbeat();
  }
}
