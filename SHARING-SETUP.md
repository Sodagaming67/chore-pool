# Turning on family sharing

Chore Pool can keep the same chores on every family device (Philip's computer, Dad's phone, ...).
It uses **Firebase**, a free online database from Google. The free plan is plenty for a family
and **needs no credit card**. A grown-up may need to do steps 1-5 with their Google account.

## 1. Make a Firebase project
1. Go to https://console.firebase.google.com and sign in with a Google account.
2. Click **Create a project** (or **Add project**). Name it `chore-pool`.
3. Turn **off** Google Analytics (not needed). Click **Create project**, then **Continue**.

## 2. Make the database
1. In the left menu, open **Build → Firestore Database**. Click **Create database**.
2. Pick a location close to you (for example `nam5 (United States)`). Click **Next**.
3. Choose **Start in production mode**. Click **Create**.

## 3. Add the safety rules
1. Still in Firestore Database, open the **Rules** tab.
2. Delete everything there and paste in everything from the file `firestore.rules` (in this folder).
3. Click **Publish**.

## 4. Get the app settings
1. Click the gear (top left) → **Project settings**.
2. Under **Your apps**, click the **`</>`** (Web) button.
3. App nickname: `Chore Pool`. Leave "Firebase Hosting" unchecked. Click **Register app**.
4. You'll see a block that starts with `const firebaseConfig = {`. Copy that whole block.

## 5. Give the settings to Philip
Send the block to Philip. He pastes it to Claude and says "put this in the chore app". Claude puts it in
`src/firebase-config.js` and puts the app online again. (These settings are not secret.
Firebase web settings are meant to be inside the app.)

## 6. Connect the devices
1. On **Philip's main computer**, open Chore Pool. In **Share with family**, click **Start sharing**.
   This sends this computer's chores and family list up to the database.
2. Pick **Dad** in the list and click **Copy invite link**.
3. Send the link **only to Dad** (text or email). Anyone with the link can see and change the family's chores.
4. Dad opens the link once on his phone or computer. From then on it's connected,
   and it opens as "Dad". (Before December 4 he'll just see "Chore Pool opens soon".)

## Good to know
- Each device still keeps its own copy, so it works offline. Changes are sent when it's back online.
- If two people change things at the same moment, both changes are kept.
- To test the sharing code without the internet: `node scripts/test-sync.mjs`
