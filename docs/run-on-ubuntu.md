# Run InvoicePal on an Ubuntu laptop

For Ubuntu 22.04 or 24.04, with about 15 GB free. Everything runs on the laptop: no account and no key is needed. Not yet
tried on a real Ubuntu laptop; CI runs the same steps on Ubuntu except the desktop tools.

## 1. Install the tools (once)

```sh
sudo apt update
sudo apt install -y git curl unzip xz-utils zip openjdk-21-jre-headless docker.io docker-compose-v2
sudo usermod -aG docker $USER

# Node 24
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash

# Flutter 3.50.2
git clone --depth 1 -b 3.50.2 https://github.com/flutter/flutter.git ~/flutter
echo 'export PATH="$HOME/flutter/bin:$PATH"' >> ~/.bashrc

# Google Chrome
curl -LO https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
sudo apt install -y ./google-chrome-stable_current_amd64.deb
```

**Restart the laptop**, so that Docker works without `sudo`. Then:

```sh
nvm install 24
flutter --version
docker run --rm hello-world
```

## 2. Get the code and prepare it (once)

```sh
git clone https://github.com/BhargaviBandaru98/InvoicePal-AI-Billing-Bookkeeping-for-Freelancers-and-Small-Shops.git invoicepal
cd invoicepal
npm install
cp .env.example .env
sed -i 's#^CHROME_PATH=.*#CHROME_PATH=/usr/bin/google-chrome#' .env
npm run contract:dart
(cd packages/api_client_dart && dart pub get && dart run build_runner build --delete-conflicting-outputs)
(cd apps/app && flutter pub get)
```

`.env` is never in Git. Without an AI key, typed bills are read by our own parser; voice notes and photos need a free
Groq key in `GROQ_API_KEY` (and for photos `GROQ_VISION_MODEL`).

## 3. Start it (every time)

Four terminals, each in the `invoicepal` folder:

```sh
docker compose up -d && npm run dev:auth     # terminal 1: database, queue, test sign-in
npm run dev:api                              # terminal 2: the server
npm run dev:worker                           # terminal 3: PDFs and AI jobs
cd apps/app && flutter run -d chrome --web-port 8090 --dart-define=AUTH_EMULATOR=localhost:9099   # terminal 4
```

The app opens on <http://localhost:8090>. The sign-in is a test one: choose "Add new account" and type any name and
email. Stop with Ctrl+C in each terminal, then `docker compose down`; the data stays.

## 4. The test app on an Android phone

The test APK talks to the laptop through the USB cable, so steps 1 to 3 (terminals 1 to 3) must be running.

1. On GitHub: Actions → the newest CI run → Artifacts → `invoicepal-test-apk`. Unzip it.
2. On the phone: Settings → About phone → tap "Build number" 7 times, then Developer options → USB debugging on.
3. With the cable connected:

```sh
sudo apt install -y adb
adb devices                         # accept the question on the phone
adb install -r app-debug.apk
adb reverse tcp:8080 tcp:8080       # again after each reconnect
adb reverse tcp:9099 tcp:9099
```

This APK is for testing only: without the cable it has no server. The one to give to others needs the deployed server.
