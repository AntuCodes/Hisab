# Hisaab
Split expenses with friends. All data stays in your browser.

## Deploy free on Render
1. Upload all files to the root of a GitHub repo.
2. On render.com: New > Web Service > connect the repo.
3. Runtime: Node. Build: `npm install`. Start: `npm start`. Instance: Free.

## Live sync
Open a group > Go live > share the link. Changes are end-to-end encrypted and relayed, never stored.
Devices sync when they are open at the same time. The free server sleeps when idle and takes about a minute to wake.

## Good to know
- Receipt photos and Non-group expenses do not sync. Deleting a group removes it only from your device.
- Clearing browser data erases everything. Use More > Download full backup.
- Receipt scanning downloads Tesseract.js once; the photo is not uploaded.
- "Fetch today's rate" sends only the two currency codes to frankfurter.app.
