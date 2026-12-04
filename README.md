# SmartCart AI

SmartCart AI is a responsive shopping assistant built with HTML5, CSS3, vanilla JavaScript, and a Flask/SQLite backend. Shopping budgets, lists, reminders, scan carts, settings, and checkout history are stored per authenticated Google account.

## Project structure

- `frontend/index.html` — semantic application shell, sidebar navigation, top bar, view root, and page modals.
- `frontend/css/style.css` — responsive dashboard, dark/light themes, cards, tables, scanner, reminders, and mobile styles.
- `frontend/js/script.js` — UI, local theme preference, Google Identity Services integration, and backend API calls.
- `backend/app.py` — Flask API, Google credential verification, session handling, and per-account state persistence.
- `backend/requirements.txt` — Python dependencies.
- `database/smartcart.db` — created automatically at runtime; ignored by Git to keep customer data private.

## Run in VS Code

1. Open the `AI-Smart-Shopping-Assistant` folder in VS Code.
2. Set `GOOGLE_CLIENT_ID` to your OAuth 2.0 Web Client ID in the environment where Flask runs. It must match the ID in the `google-client-id` meta tag.
3. Install and start the Flask backend:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:GOOGLE_CLIENT_ID = "YOUR_CLIENT_ID.apps.googleusercontent.com"
python app.py
```

4. Open `http://localhost:5500`. Customer shopping data is stored in `database/smartcart.db` and scoped to the signed-in Google account.

## Google sign-in

Google Identity Services loads from `accounts.google.com`. Set a real GIS Web Client ID by replacing the empty `google-client-id` meta content in `frontend/index.html`:

```html
<meta name="google-client-id" content="YOUR_CLIENT_ID.apps.googleusercontent.com">
```

In Google Cloud Console, add `http://localhost:5500` as an authorized JavaScript origin. The Flask API verifies the ID token with Google and checks that its audience matches `GOOGLE_CLIENT_ID`.

## Features

- Persistent shopping list, budget, scan cart, history, reminders, and theme
- Desktop and mobile sidebar navigation
- Market price lookup and scan-to-cart mock checkout
- 80% budget warning and over-budget alerts
- Duplicate and cheaper-alternative recommendations
- Optional browser reminder notifications