# Turning on the real backend

Free Firebase plan, no card needed.

1. Go to https://console.firebase.google.com, choose **Create a project**, name it (for example `grammy-picks`). Analytics can stay off.
2. **Authentication** > Get started > **Email/Password** > turn on the first switch > Save. Then **Add new provider** > **Google** > Enable > choose your support email > Save.
3. **Firestore Database** > Create database > pick a location > start in **production mode**.
4. Firestore > **Rules** tab > replace everything with the contents of `firestore.rules` > **Publish**.
5. Project settings (gear) > **Your apps** > web icon `</>` > give it a nickname > Register. Copy the `firebaseConfig` values into `config.js`, so it reads `window.G27_CONFIG = { apiKey: "...", authDomain: "...", ... };`

   That config is safe to publish. Never download or share a "service account" or "private key" file; the game does not need one.
6. After the site is on GitHub Pages: Authentication > Settings > **Authorized domains** > add `YOUR-GITHUB-NAME.github.io`.
7. Make yourself the host: create your account in the game, then in Authentication > Users copy your **User UID**. In Firestore > Data, start a collection called `hosts` with that UID as the document ID (any field, for example `host` = `true`). Reload the game.

Hosts can mark winners after ballots lock, and remove ballots.

# Automatic winners

`auto/winners.mjs` reads the winners from Wikipedia on Grammy night and saves them. GitHub runs it (`.github/workflows/winners.yml`). It signs in as a normal account that can only write winners, so no private key is needed.

1. Firebase > Authentication > Users > **Add user**: make an account for the bot with a long password that you use nowhere else. Copy its **User UID**.
2. Firestore > Data > **Start collection** `bots`, with that UID as the document ID (any field, for example `bot` = `true`).
3. GitHub repo > Settings > Secrets and variables > **Actions** > New repository secret: `BOT_EMAIL`, then `BOT_PASSWORD`.
4. GitHub repo > **Actions** > Grammy winners > **Run workflow** > `check`. Green means it works.

A winner you mark or change yourself is never overruled.
