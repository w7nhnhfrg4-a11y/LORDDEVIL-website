# LORDDEVIL — personal website

A responsive black-and-red personal website with animated sections, account registration/login, a private admin dashboard, synthesized background ambience and real-time community chat.

## Requirements
- Node.js 20 or newer
- npm

## Run locally
1. Extract this folder.
2. In this folder, install packages:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env`.
4. Set a long random `SESSION_SECRET` (at least 32 characters).
5. Set `ADMIN_EMAIL` to the email address you will use for your admin account.
6. Start:
   ```bash
   npm start
   ```
7. Open `http://localhost:3000` in your browser.
8. Create an account using the exact `ADMIN_EMAIL` address. That account receives the admin role.

## Features
- Responsive layout for phones, tablets and desktops
- Animated hero emblem, scroll reveal and hover effects
- Sign up and sign in; passwords are hashed with bcrypt
- Session cookies are HTTP-only and SameSite strict
- Admin dashboard: member counts, member list, message list and message deletion
- Live chat using Socket.IO; only signed-in users can send messages
- Original synthesized ambient tones using Web Audio (no music file required)

## Important deployment/security notes
- This is a working starter project, not a security-audited production service.
- Use HTTPS in production and set `NODE_ENV=production`.
- Use a strong, private `SESSION_SECRET`; never publish your `.env` file.
- Keep Node.js and dependencies updated. Add email verification, password reset, CSRF protection, moderation/reporting and backups before opening registration to the public.
- The SQLite database and sessions are stored in `data/`. Back up this directory.
- The account matching `ADMIN_EMAIL` becomes admin only at registration time. Set it before creating your account. Do not let anyone else register that email.
- The music button plays a simple original synthesized ambient pattern, not a commercial song.
