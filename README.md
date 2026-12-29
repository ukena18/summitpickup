# Summit Pickup Footy — homepage update

**Updating the existing website?** Add your photos to `public/photos/`, then deploy the complete project to the **same Netlify site** using its normal build/deployment process. The original new-site instructions below only apply if you intentionally want a separate site with empty data. The homepage changes do not modify the API or stored records.
# Summit County Pickup — JSON-backed Netlify edition

This project uses Netlify Blobs to store **JSON objects** for games, registrations, waiting lists and organizer audit records. No Postgres or Netlify Database is required.

## Deploy to the NEW Netlify account/project

1. Upload/push **this complete extracted project folder** to the repository connected to your new Netlify project, or link this folder using the Netlify CLI.
2. Build: `npm run build`; publish: `public`; functions: `netlify/functions` (already configured in `netlify.toml`).
3. In the **new** site's Environment variables, set `SOCCER_ADMIN_SECRET` to a long, private secret. Do not put it in source control.
4. Deploy. The API uses Netlify Blobs and creates records on demand; there is no database setup step.
5. Check the page, create a test game, register and cancel a test player, and verify persistence after a refresh.

## Important limitations

- Static JSON files included in `public/` are read-only at runtime. Netlify Blobs stores JSON records persistently across deploys and server restarts.
- This storage is suitable for small, low-traffic pickup games, but it does **not** provide database transactions or guaranteed capacity limits under concurrent signups. Two people registering at precisely the same moment may overbook. If strict capacity/waitlist accuracy is essential, use a transactional backend.
- The records belong to a **Netlify site**, not your local ZIP. Deploying to a new Netlify account/project starts with empty game and registration data; old-site Blobs do **not** transfer automatically.
- Blobs are shared across deploy previews and production on the same site. Do not submit real/test registrations on a preview if you need isolated production data.
- To inspect your records, use Netlify dashboard **Data & Storage → Blobs**, store `summit-soccer-data`.

## Reports and recovery

Admin → Reports exports completed games by inclusive Mountain Time dates. Blank dates include the entire history. Each CSV row represents one confirmed registration. Count only the attended rows for player visits. Unmarked players are not classified as no-shows.

The published nightly-backup function runs at 09:00 UTC. Admin → Reports also offers Back up now. Both read the site-wide summit-soccer-data store. The private summit-soccer-backups store keeps 30 nightly archives and one manual archive. A manual backup on a preview uses the same stores. Each archive is checked by reading the saved bytes before older copies are pruned. The dashboard flags a nightly backup older than 36 hours. If the timestamp is missing or overdue, check the nightly-backup function logs.

These archives contain personal information and registration verification data. Keep them private. They cover the site's stored JSON records, including venue media, and exclude repository files and environment variables. A separate store on the same site cannot protect against deletion of the entire site.

For recovery, retrieve a known good file under snapshots/ in the backup store using authorized Netlify access. Decompress the .json.gz file. Each version 1 archive is self-contained. Its records array has the original key and JSON value for each record. The etag field is only used for incremental reads. Restore each key and value with setJSON into an isolated recovery store first, and check game counts, registrations and attendance. Reads during backup are not transactional, so review changes around the snapshot time. Preserve current records before reconciling any changes with the live store.

## Local tests

`npm test` tests the game/registration business rules using an in-memory fixture. It does not exercise live Netlify Blobs.

## Organizer player management
In Organizer tools > Manage scheduled games, click **Manage players** under a game. The organizer can change a registered player's display name, or remove them from that game. Removing a confirmed player promotes the next waitlisted player. These actions require SOCCER_ADMIN_SECRET and do not reveal player device secrets. Changes persist in the site's Netlify Blobs storage. Note that Netlify Blobs does not provide transactions; simultaneous requests can race.

## Dark theme and mobile roster update

The interface now uses a midnight-blue dark theme across its calendar, game details, organizer tools, forms, and dialogs. Opening **Player roster** on a game displays individually styled confirmed-player entries and the ordered waitlist. Layouts adapt down to narrow mobile widths. This is a presentation update: it does not modify the Netlify Blobs storage format or overwrite existing game/player records.


## Admin archive & attendance (new)

- Games remain publicly visible until **24 hours after scheduled end**, using the America/Denver time zone, then disappear from public upcoming games.
- The protected **Admin** dashboard keeps all past games under **Game archive & attendance** without deleting existing Netlify Blobs data.
- Click **View attendance & players** and check **Attended** beside each confirmed player to record actual turnout. Counts update and persist in Blobs across redeployments.
- Admin login wording is now **Admin → Password → Log in**. The password still comes from the existing `SOCCER_ADMIN_SECRET` Netlify environment variable.
- This does not migrate data from a different Netlify site; deploy to the same site to retain records. Netlify Blobs is not a transactional database and simultaneous booking requests can race.

## Homepage and community photo gallery

The website now opens on a community homepage. Click **Upcoming games** or **Find a game** to access the original booking screen. The admin cog, password, existing game data, registrations, waiting lists, player profiles, attendance and archive use the same backend as before.

### Add your own pictures

1. Copy your pictures into **public/photos/**. Subfolders work too. JPG, JPEG, PNG, WebP, AVIF and GIF are supported.
2. To choose the main homepage photo, name one of them **hero.jpg** (or hero.png, hero.webp). Otherwise the first photo in filename order is used.
3. The Netlify build automatically generates the gallery index from the photos. If preparing a manual deployment, run **Update-Photo-Gallery.cmd** (requires Node.js), or run `node scripts/build-gallery.mjs` from the project folder before deploying.
4. Deploy the complete source project to the **same Netlify site** using its connected repository/build or a Netlify CLI deployment that includes Functions. Do not upload only the public folder as a standalone static site: the booking API is a Netlify Function. Keep the existing SOCCER_ADMIN_SECRET environment variable and site-wide Blob store.

The homepage has a responsive photo grid, full-size photo viewer with previous/next controls, and a Show more button for large collections. It works with an empty photo folder too. Resize particularly large photos before adding them, and publish only pictures you have permission to share.


