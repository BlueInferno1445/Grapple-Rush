# Grapple Rush: multiplayer setup

Solo works anywhere. Co-op and PvP need the game hosted on a real web address (GitHub Pages) and a free Supabase project, which is only used to introduce players to each other. Once connected, players talk directly (WebRTC), so gameplay traffic never touches Supabase or its message limits.

## 1. Supabase (5 minutes)
1. Create a free project at supabase.com.
2. Project Settings > API: copy the **Project URL** and the **anon public key**.
3. Realtime > Settings: make sure public channels are allowed (that is, "Private channels only" is off).
4. Open `net.js` and paste both values into `SUPABASE_URL` and `SUPABASE_ANON_KEY` at the top. The anon key is meant to be public.

## 2. GitHub Pages
1. Create a repository and upload every file in this folder (keep them together at the root).
2. Settings > Pages > Deploy from branch > `main` / root.
3. Share the `https://<you>.github.io/<repo>/` link. Everyone opens it, one person creates a lobby, and the others join with the 4-letter code.

## How it works
- The lobby creator is the host. Their browser runs the enemies, waves, bosses and weapon drops, and everyone else follows their snapshots.
- Each player's own movement and hits are decided on their own machine, so movement and shooting feel instant.
- Up to 8 players. Every player connects to every other, so the host's upload carries the most.
- If the host leaves, the lobby closes.

## Known limits
- Players on some strict school or office networks may not be able to connect peer to peer. Fixing that needs a TURN relay server, which isn't free. Add one to `NET_CONFIG.ICE` if you need it.
- PvP coins and unlocks are stored in each player's browser.
