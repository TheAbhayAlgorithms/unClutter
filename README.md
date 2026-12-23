# UnClutter

Minimalist, installable Next.js web application.

Live app: [https://to-un-clutter.vercel.app](https://to-un-clutter.vercel.app)

## Key Features

- **Installable PWA**: Includes `src/app/manifest.ts`, app icons, and browser/iOS Home Screen install support.
- **Zero-Backend Client App**: Runs directly in the browser with no external database or API keys required.

## Tech Stack

- **Framework**: Next.js 16.5 (App Router), React 19, TypeScript 5

## Prerequisites

- Node.js 20+ and npm

## Installation & Running

```bash
git clone https://github.com/TheAbhayAlgorithms/unClutter.git
cd unClutter
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Available scripts in `package.json`:

- `npm run dev` — Start development server
- `npm run build` — Build for production
- `npm run start` — Start production server
- `npm run lint` — Run ESLint

## Folder Structure

```text
.
├── src/app/        # App Router page, layout, globals.css, manifest.ts, icons
├── public/         # Static assets
└── package.json    # Scripts and dependencies
```

## Design Decisions & Known Limitations

- **No automated test suite**: `package.json` includes `npm run lint` and `npm run build`, but no unit or E2E tests.

## Contributing

1. Fork the repository and create a feature branch.
2. Run `npm run lint` and `npm run build` before opening a pull request.
