# MS — منصة لتنظيم المذاكرة | Study Planning Platform

منصة ويب تساعد الطلاب على تنظيم المذاكرة: عدّاد تنازلي للاختبارات، مهام مع نسبة إنجاز، مؤقت تركيز (Pomodoro)، خطة مذاكرة ذكية، ومجموعات مذاكرة مع الأصدقاء.

A web platform that helps students plan their studying: exam countdowns, tasks with progress, a Pomodoro timer, a smart study plan, and friend study groups.

## Features
- Live countdown to the next exam
- Exams with difficulty levels and a smart 5-day plan suggestion
- Tasks with an animated progress ring
- Pomodoro focus timer
- Study groups with invite codes and shared progress
- Works in guest mode (browser storage) when the server is not running, and in account mode (synced) when it is
- Light / dark mode, responsive, mobile-first, RTL (Arabic)

## Tech stack
HTML, CSS, JavaScript (frontend) · Node.js + Express · SQLite (better-sqlite3) · JWT auth (bcryptjs)

## Run locally
```bash
npm install
JWT_SECRET=your-secret npm start
# open http://localhost:3000
```

## Project structure
```
public/index.html   Frontend
server.js           REST API + database
package.json
```

## API
| Method | Route | Description |
|---|---|---|
| POST | /api/register, /api/login | Create account / sign in (returns a JWT) |
| GET, POST, DELETE | /api/exams | Manage exams |
| GET, POST, DELETE | /api/tasks | Manage tasks |
| PATCH | /api/tasks/:id/toggle | Mark a task done / undone |
| GET, POST | /api/groups | List my groups / create a group |
| POST | /api/groups/join | Join a group with an invite code |
| GET | /api/health | Health check |
| GET | /api/groups/:id/progress | Members' progress |

Send the token as `Authorization: Bearer <token>`.

## Roadmap
- [x] Connect the frontend to the API (login screen, synced data, real study groups)
- [ ] English / Arabic language switch
- [ ] Installable PWA with notifications
- [ ] Rate limiting and input hardening before public deployment
- [ ] Automated tests and CI

## License
MIT
