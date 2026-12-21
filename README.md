# Gatherlane

Gatherlane is a full-stack MERN social media platform for sharing updates, finding people, and chatting in real time. I built it as a portfolio project after completing a MERN course.

[Live demo](https://gatherlane-social-media-project.onrender.com) · [LinkedIn launch post](https://lnkd.in/p/dYg5FwWC)

![Gatherlane feed showing the post composer, a sample post, and the Ask AI launcher](docs/gatherlane-feed.png)

*Gatherlane's feed with sample content.*

## Features

- Create an account with an email and password, customize your profile, and follow other accounts.
- Publish text, photo, and video posts or temporary status updates. Like, comment on, and bookmark posts.
- Send direct and group messages in real time with Socket.IO.
- Get notifications for messages and social activity.
- Use **Ask AI** for Tavily-powered web answers with clickable sources. Private questions and answers are cleared when you close the panel or refresh.
- Use the responsive interface in light or dark mode.

## Tech stack

| Layer | Tools |
| --- | --- |
| Frontend | React, Vite, Tailwind CSS |
| Backend | Node.js, Express, JWT, Socket.IO |
| Database | MongoDB Atlas, Mongoose |
| Integrations | Tavily for web answers, Brevo for production recovery emails |
| Hosting | Render |

## Run locally

Use **Node.js 22.12 or newer** and a MongoDB connection string. From the repository root, install both sets of dependencies.

```bash
npm ci --prefix backend
npm ci --prefix frontend
```

Create `backend/.env` with these values. Keep this file local.

```dotenv
MONGODB_URI=your_mongodb_connection_string
JWT_SECRET=your_long_random_secret
```

Add `TAVILY_API_KEY` to enable Ask AI. Signup works without an email delivery provider. To use email-based password recovery on a supported account, configure email delivery as well.

Open two terminals at the repository root. In the first, start Express.

```bash
cd backend
node --env-file=.env --watch index.js
```

In the second, start Vite.

```bash
npm --prefix frontend run dev
```

Open [localhost:5173](http://localhost:5173). Vite forwards API and Socket.IO requests to Express on port `5000`.

## Deployment

The Render web service serves the React build, REST API, and Socket.IO from one HTTPS origin.

| Render setting | Value |
| --- | --- |
| Root directory | Repository root |
| Build command | `npm ci --prefix backend && npm ci --include=dev --prefix frontend && npm run build --prefix frontend` |
| Start command | `node backend/index.js` |

Set `NODE_ENV=production`, `MONGODB_URI`, and a production `JWT_SECRET` in Render. Set `APP_URL` to the public HTTPS URL for password-reset links. If using Brevo, set `BREVO_API_KEY` and `MAIL_FROM` to a verified sender address. Use Render’s outbound IP ranges in the Atlas access list.

On Render's free tier, the demo can take a moment to wake up after inactivity.
