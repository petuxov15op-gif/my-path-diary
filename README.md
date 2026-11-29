# My Path

A mobile-first personal journal for nutrition, workouts, and body weight. My Path is an installable progressive web app with a conversational interface, daily summaries, and optional Google Sheets synchronization. The interface is currently in Russian.

[Русская документация](README.ru.md)

## Screenshots

These screenshots use synthetic test data.

| Chat | Nutrition | Activity and weight |
|:---:|:---:|:---:|
| ![Chat](docs/screenshots/chat.png) | ![Nutrition dashboard](docs/screenshots/nutrition.png) | ![Activity and weight](docs/screenshots/activity.png) |

## Features

- Record meals, workouts, and weight in a single conversation, including multiple photos per message.
- Review daily nutrition totals, goals, meals, workouts, and weight charts.
- Find nutrition information by barcode or search a built-in food catalog; save products for reuse.
- Store journal entries and photos in the browser using IndexedDB; retry messages after an error.
- Optionally sync journal data with two configured Google Sheets. Photos remain on the device and are not sent to Sheets.
- Install the app as a PWA on supported devices.

AI conversation and image analysis require a configured model. Estimates depend on the model and should be checked. When a model is configured, relevant conversation context, journal entries, and submitted photos are sent to the chosen AI provider. Journal data remains in the browser unless you use an integration.

## Getting started

Requirements: Node.js 22 and npm.

```sh
npm ci
npm run build
npm start
```

Open the local address printed in the terminal. The journal starts empty; use the example button to explore the demo. For development, keep the backend running and start the Vite development server in a second terminal:

```sh
npm run dev
```

## Configuration

- **AI:** set `MOY_PUT_OLLAMA_MODEL` to use a local Ollama model, or set `MOY_PUT_AI_KEY` and `MOY_PUT_AI_MODEL` for an OpenAI-compatible provider. `MOY_PUT_OLLAMA_URL` and `MOY_PUT_AI_BASE_URL` can override the respective endpoints. Image analysis requires a vision-capable model that supports structured JSON output.
- **Google Sheets:** configure `GOOGLE_APPLICATION_CREDENTIALS` with the path to a service-account JSON file, plus `MOY_PUT_FOOD_SHEET_ID` and `MOY_PUT_TRAINING_SHEET_ID`. Enable the Sheets API and share the selected sheets with the service account. Start with test copies.
- **Remote hosting:** configure HTTPS, `MOY_PUT_PRIVATE_ORIGIN`, and a strong `MOY_PUT_ACCESS_PASSWORD`. Keep credentials outside the repository. See [the Russian documentation](README.ru.md) for deployment and integration details.

## Checks

```sh
npm test
npm run build
```

## Stack

React, TypeScript, Vite, Node.js, IndexedDB, and a service worker. Optional integrations include Ollama or an OpenAI-compatible AI provider, Google Sheets, Open Food Facts, and Tesseract.js.
