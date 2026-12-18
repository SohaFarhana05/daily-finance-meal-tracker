# Daily Finance & Maid Meal Tracker

A zero-dependency, mobile-friendly full-stack web application built with **Node.js**, **HTML5**, **CSS3**, and **Vanilla JavaScript** for tracking daily maid meals, personal expenses, and monthly EMIs (principal vs. interest) with password-protected sign-in.

## Features

- **Email + Password Sign-In**: Protected by `APP_EMAIL` and `APP_PASSWORD` with HMAC-signed `HttpOnly` cookies (default local login: `admin@example.com` / `1234` — set via environment variables when hosting).
- **Maid Meal Tracker (Date-wise)**:
  - Log **0 Meals** (Office/Off — ₹0), **1 Meal** (₹125), or **2 Meals** (₹250) per day, with configurable per-meal rate and optional notes.
  - Color-coded monthly calendar (blocks future dates), payment history, and CSV export.
- **Daily Expense Bucket**:
  - Track daily personal spending by amount, reason, and category (**Personal**, **Food & Tea**, **Groceries**, **Travel**, **Other**) with monthly totals and category breakdowns.
- **Monthly EMI Sheet (3 EMIs)**:
  - Supports both **Fixed Monthly (Bank)** and **Flexible (Self-Pay)** EMIs.
  - Tracks **Carried Forward** principal & interest from past months.
  - Enter **Amount Paid** and **Actual Cut (Principal)** per month — **Interest** (`Paid − Actual Cut`) and **Remaining Loan** are calculated automatically.
- **Backup & Restore**: Download full JSON backups and restore anytime from Settings, plus per-tab CSV exports.

## Run Locally

```bash
node server.js
```

Open [http://localhost:3000](http://localhost:3000) and sign in (default password: `1234`, or set `APP_PASSWORD=yourpassword node server.js`).

## Push to GitHub

```bash
git remote add origin https://github.com/<your-username>/daily-finance-meal-tracker.git
git branch -M main
git push -u origin main
```

## Host for 1 Year+ (Recommended: Fly.io with Persistent Volume)

1. Install Fly CLI (`brew install flyctl`) and sign in (`fly auth login`).
2. Launch & set your password:
   ```bash
   fly launch --no-deploy
   fly secrets set APP_EMAIL="your-email@example.com" APP_PASSWORD="your-strong-password"
   fly deploy
   ```
   `fly.toml` mounts a persistent volume at `/app/data` so your `db.json` survives restarts and deployments for the full year.

### Alternative: Docker / VPS

```bash
docker build -t maid-meal-tracker .
docker run -d -p 3000:3000 -e APP_PASSWORD="your-strong-password" -v $(pwd)/data:/app/data --name tracker maid-meal-tracker
```
